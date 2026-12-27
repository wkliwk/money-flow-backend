// Most suites sign JWTs for ids that have no User document. Stub the existence check for them;
// suites that exercise it (deleted-user-token.test.ts) call jest.unmock('../src/utils/userExists').
jest.mock('../src/utils/userExists', () => ({
  userExists: async (): Promise<boolean> => true,
  invalidateUserCache: (): void => undefined,
  clearUserExistsCache: (): void => undefined,
}));
