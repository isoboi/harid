// Серверный рендер Angular на Vercel: всё, чего нет в статике, отдаёт reqHandler из сборки.
export default async function handler(req, res) {
  const { reqHandler } = await import('../dist/harid/server/server.mjs');
  return reqHandler(req, res);
}
