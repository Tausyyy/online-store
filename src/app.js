import express from 'express';
import swaggerUi from 'swagger-ui-express';
import fs from 'node:fs';
import YAML from 'yaml';

import { errorHandler } from './middleware/errorHandler.js';
import cartRoutes from './routes/cartRoutes.js';
import salesRoutes from './routes/salesRoutes.js';
import catalogRoutes from './routes/catalogRoutes.js';

const app = express();

const openApiDocument = YAML.parse(
  fs.readFileSync(
    new URL('../docs/openapi/openapi.yaml', import.meta.url),
    'utf8'
  )
);

app.use(express.json());

// Swagger UI
app.use(
  '/api-docs',
  swaggerUi.serve,
  swaggerUi.setup(openApiDocument)
);

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Online Store API is running',
  });
});

// API routes
app.use('/api', cartRoutes);
app.use('/api', salesRoutes);
app.use('/api', catalogRoutes);

// Error handler
app.use(errorHandler);

export default app;
