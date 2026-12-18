// An error that is shown to the user. message is in Hebrew, code is for the client and tests.
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', `${what} לא נמצא`);
export const forbidden = () => new AppError(403, 'forbidden', 'אין הרשאה');
export const badRequest = (code: string, message: string) => new AppError(400, code, message);
