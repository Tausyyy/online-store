export function errorHandler(err, req, res, next) {
  const status = err.status || 500;

  res.status(status).json({
    success: false,
    error: {
      code: err.code || 'INTERNAL_SERVER_ERROR',
      message: status === 500
        ? 'Internal server error'
        : err.message,
    },
  });
}
