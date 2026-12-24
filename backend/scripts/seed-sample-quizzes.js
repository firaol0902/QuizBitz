// Adds sample quizzes for an existing admin, so a fresh database has something to host:
// `npm run db:seed -- host@example.com`. The quizzes go through the same service and
// validation as the quiz builder, are owned by that admin and can be edited or deleted
// like any other. Running it again skips quizzes that admin already has. Refused in production.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { createPrismaClient } from '../src/lib/prisma.js';
import { quizInputSchema } from '../src/modules/quizzes/quiz.schemas.js';
import { createQuizService } from '../src/modules/quizzes/quiz.service.js';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const q = (text, options, correctIndex, timeLimitSeconds = 20) => ({
  text,
  timeLimitSeconds,
  options: options.map((option) => ({ text: option })),
  correctIndex,
});

const SAMPLE_QUIZZES = [
  {
    title: 'General knowledge warm-up',
    description: 'Ten quick questions to get the room going.',
    questions: [
      q('What is the largest planet in our solar system?', ['Saturn', 'Jupiter', 'Neptune', 'Earth'], 1),
      q('How many continents are there?', ['5', '6', '7', '8'], 2, 10),
      q('Which gas do plants absorb from the air?', ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Helium'], 2),
      q('What is the boiling point of water at sea level?', ['90 °C', '100 °C', '110 °C', '120 °C'], 1, 10),
      q('Which ocean is the largest?', ['Atlantic', 'Indian', 'Arctic', 'Pacific'], 3),
      q('How many sides does a hexagon have?', ['5', '6', '7', '8'], 1, 10),
      q('What is the chemical symbol for gold?', ['Go', 'Gd', 'Au', 'Ag'], 2),
      q('Which is the longest river in Africa?', ['Congo', 'Niger', 'Zambezi', 'Nile'], 3),
      q('How many minutes are in a day?', ['1,440', '1,240', '1,640', '960'], 0, 30),
      q('Which instrument has 88 keys?', ['Organ', 'Piano', 'Accordion', 'Harpsichord'], 1),
    ],
  },
  {
    title: 'Web development basics',
    description: 'For a room full of builders.',
    questions: [
      q('What does HTML stand for?', ['Hyper Text Markup Language', 'High Tech Modern Language', 'Hyperlink Text Mode Language', 'Home Tool Markup Language'], 0),
      q('Which HTTP status code means "Not Found"?', ['200', '301', '404', '500'], 2, 10),
      q('Which cookie attribute stops JavaScript from reading a cookie?', ['Secure', 'HttpOnly', 'SameSite', 'Path'], 1, 30),
      q('Which HTTP method is meant to be safe and idempotent?', ['POST', 'PATCH', 'GET', 'DELETE'], 2),
      q('What does CSS stand for?', ['Creative Style Sheets', 'Cascading Style Sheets', 'Computer Style Syntax', 'Colorful Style Sheets'], 1),
      q('Which port does HTTPS use by default?', ['80', '8080', '443', '22'], 2, 10),
    ],
  },
  {
    title: 'Draft: science round',
    description: 'Unfinished on purpose: open it in the quiz builder to complete and publish it.',
    questions: [
      q('What is the speed of light, roughly?', ['300,000 km/s', '30,000 km/s', '3,000 km/s', '3,000,000 km/s'], 0, 30),
      q('Which particle has a negative charge?', ['Proton', 'Neutron', 'Electron', ''], null),
    ],
    draft: true,
  },
];

const email = z.email().safeParse(process.argv[2]?.trim().toLowerCase());
if (!email.success) {
  console.error('Usage: npm run db:seed -- admin@example.com   (an existing admin account)');
  process.exit(1);
}
const config = loadConfig({ ...process.env, LOG_LEVEL: 'silent' });
if (config.isProduction) {
  console.error('Refusing to add sample quizzes to a production database.');
  process.exit(1);
}

const prisma = createPrismaClient(config);
try {
  const owner = await prisma.user.findFirst({ where: { email: email.data, role: 'admin' } });
  if (!owner) {
    console.error(`No admin uses ${email.data}. Register it, run "npm run admin:promote -- ${email.data}", then try again.`);
    process.exitCode = 1;
  } else {
    const quizzes = createQuizService({ prisma });
    for (const { draft, ...input } of SAMPLE_QUIZZES) {
      const exists = await prisma.quiz.count({ where: { ownerId: owner.id, title: input.title, archivedAt: null } });
      if (exists) {
        console.log(`skip     ${input.title} (already there)`);
        continue;
      }
      // The same validation the API applies to the quiz builder.
      const quiz = await quizzes.create(owner.id, quizInputSchema.parse(input));
      if (!draft) await quizzes.publish(owner.id, quiz.id);
      console.log(`${draft ? 'draft  ' : 'published'} ${input.title} (${input.questions.length} questions)`);
    }
  }
} finally {
  await prisma.$disconnect();
}
