import type {} from '@testing-library/jest-dom/vitest';
import * as domMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, expect } from 'vitest';

// Register jest-dom's matchers on the `expect` this file (and so every test) gets from Vitest.
// Importing '@testing-library/jest-dom/vitest' instead lets jest-dom import Vitest itself; when
// that resolved to a different copy, every DOM assertion failed with "Invalid Chai property".
expect.extend(domMatchers);

afterEach(cleanup);

// findBy*/waitFor give up after 1 s by default, which a busy machine (or CI runner) can exceed
// while lazily loaded pages render. A failure still fails, just after 3 s.
configure({ asyncUtilTimeout: 3000 });

// jsdom has no modal dialog support; the open attribute is enough for these tests.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
