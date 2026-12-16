export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public issues?: { code: string; message: string }[],
  ) {
    super(message);
  }
}
export const notFound = (what = 'Kayıt') => new AppError(404, 'not_found', `${what} bulunamadı.`);
