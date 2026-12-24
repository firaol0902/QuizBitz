import { AppError } from '../../lib/errors.js';
import { publishProblems } from './quiz.schemas.js';

const ACTIVE_GAME = { status: { in: ['lobby', 'in_progress'] } };
// Temporary offset that frees every position while questions are reordered.
const POSITION_SHIFT = 1000;

const notFound = () => new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz not found');

const withContent = {
  questions: {
    orderBy: { position: 'asc' },
    include: { answerOptions: { orderBy: { position: 'asc' } } },
  },
};

/** Authoring view, for the owner only: includes which option is correct. */
export function toQuizDetail(quiz) {
  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description ?? '',
    status: quiz.status,
    updatedAt: quiz.updatedAt.toISOString(),
    questions: quiz.questions.map((question) => {
      const correctIndex = question.answerOptions.findIndex((option) => option.isCorrect);
      return {
        id: question.id,
        text: question.text,
        timeLimitSeconds: question.timeLimitSeconds,
        points: question.points,
        options: question.answerOptions.map((option) => ({ id: option.id, text: option.text })),
        correctIndex: correctIndex === -1 ? null : correctIndex,
      };
    }),
  };
}

function questionCreateData(question, position) {
  return {
    position,
    text: question.text,
    timeLimitSeconds: question.timeLimitSeconds,
    points: question.points,
    answerOptions: {
      create: question.options.map((option, i) => ({
        position: i,
        text: option.text,
        isCorrect: question.correctIndex === i,
      })),
    },
  };
}

export function createQuizService({ prisma }) {
  /** Loads a quiz owned by `ownerId`. Someone else's quiz is reported as missing, not forbidden. */
  async function findOwned(db, ownerId, quizId, include) {
    const quiz = await db.quiz.findFirst({ where: { id: quizId, ownerId, archivedAt: null }, include });
    if (!quiz) throw notFound();
    return quiz;
  }

  async function assertNotInPlay(db, quizId) {
    const active = await db.game.count({ where: { quizId, ...ACTIVE_GAME } });
    if (active > 0) {
      throw new AppError(409, 'QUIZ_IN_PLAY', 'This quiz is being played right now. End the game first.');
    }
  }

  return {
    async list(ownerId) {
      const quizzes = await prisma.quiz.findMany({
        where: { ownerId, archivedAt: null },
        orderBy: { updatedAt: 'desc' },
        include: { _count: { select: { questions: true, games: true } } },
      });
      return quizzes.map((quiz) => ({
        id: quiz.id,
        title: quiz.title,
        description: quiz.description ?? '',
        status: quiz.status,
        questionCount: quiz._count.questions,
        gameCount: quiz._count.games,
        updatedAt: quiz.updatedAt.toISOString(),
      }));
    },

    async get(ownerId, quizId) {
      return toQuizDetail(await findOwned(prisma, ownerId, quizId, withContent));
    },

    async create(ownerId, input) {
      const quiz = await prisma.quiz.create({
        data: {
          ownerId,
          title: input.title,
          description: input.description || null,
          questions: { create: input.questions.map((question, i) => questionCreateData(question, i)) },
        },
        include: withContent,
      });
      return toQuizDetail(quiz);
    },

    /**
     * Replaces a quiz's content. Existing questions and options are updated in place, so answers
     * already given in past games keep pointing at the same rows.
     */
    async update(ownerId, quizId, input) {
      const quiz = await prisma.$transaction(async (tx) => {
        const current = await findOwned(tx, ownerId, quizId, withContent);
        await assertNotInPlay(tx, quizId);
        if (current.status === 'published') {
          const problems = publishProblems(input);
          if (problems.length > 0) {
            throw new AppError(
              422,
              'QUIZ_INCOMPLETE',
              'A published quiz must stay complete. Fix the highlighted fields or unpublish it first.',
              problems,
            );
          }
        }

        const existing = new Map(current.questions.map((question) => [question.id, question]));
        const keptIds = new Set(input.questions.map((q) => q.id).filter((id) => id && existing.has(id)));
        const removedIds = current.questions.map((q) => q.id).filter((id) => !keptIds.has(id));

        if (removedIds.length > 0) {
          const played = await tx.playerAnswer.count({ where: { questionId: { in: removedIds } } });
          if (played > 0) {
            throw new AppError(
              409,
              'QUESTION_PLAYED',
              'A question you removed has answers from a past game, so it cannot be deleted. Create a new quiz instead.',
            );
          }
          await tx.question.deleteMany({ where: { id: { in: removedIds } } });
        }

        await tx.question.updateMany({
          where: { quizId },
          data: { position: { increment: POSITION_SHIFT } },
        });

        for (const [position, question] of input.questions.entries()) {
          const previous = question.id ? existing.get(question.id) : undefined;
          if (!previous) {
            await tx.question.create({ data: { quizId, ...questionCreateData(question, position) } });
            continue;
          }
          await tx.question.update({
            where: { id: previous.id },
            data: { position, text: question.text, timeLimitSeconds: question.timeLimitSeconds, points: question.points },
          });
          // Clear first: the database allows at most one correct option at any moment.
          await tx.answerOption.updateMany({ where: { questionId: previous.id }, data: { isCorrect: false } });
          for (const [i, option] of question.options.entries()) {
            await tx.answerOption.updateMany({
              where: { questionId: previous.id, position: i },
              data: { text: option.text, isCorrect: question.correctIndex === i },
            });
          }
        }

        return tx.quiz.update({
          where: { id: quizId },
          data: { title: input.title, description: input.description || null },
          include: withContent,
        });
      });
      return toQuizDetail(quiz);
    },

    async publish(ownerId, quizId) {
      const quiz = toQuizDetail(await findOwned(prisma, ownerId, quizId, withContent));
      const problems = publishProblems(quiz);
      if (problems.length > 0) {
        throw new AppError(422, 'QUIZ_INCOMPLETE', 'Finish the quiz before publishing it.', problems);
      }
      const updated = await prisma.quiz.update({
        where: { id: quizId },
        data: { status: 'published' },
        include: withContent,
      });
      return toQuizDetail(updated);
    },

    async unpublish(ownerId, quizId) {
      await findOwned(prisma, ownerId, quizId);
      await assertNotInPlay(prisma, quizId);
      const updated = await prisma.quiz.update({
        where: { id: quizId },
        data: { status: 'draft' },
        include: withContent,
      });
      return toQuizDetail(updated);
    },

    /** Deletes a quiz, or archives it when past games reference it so their results survive. */
    async remove(ownerId, quizId) {
      return prisma.$transaction(async (tx) => {
        await findOwned(tx, ownerId, quizId);
        await assertNotInPlay(tx, quizId);
        const games = await tx.game.count({ where: { quizId } });
        if (games > 0) {
          await tx.quiz.update({ where: { id: quizId }, data: { archivedAt: new Date(), status: 'draft' } });
          return { archived: true };
        }
        await tx.quiz.delete({ where: { id: quizId } });
        return { archived: false };
      });
    },

    /** Everything a game needs, including correct answers, which stay on the server. */
    async getPlayable(ownerId, quizId) {
      const quiz = await findOwned(prisma, ownerId, quizId, withContent);
      if (quiz.status !== 'published') {
        throw new AppError(409, 'QUIZ_NOT_PUBLISHED', 'Publish the quiz before hosting it.');
      }
      return quiz;
    },
  };
}
