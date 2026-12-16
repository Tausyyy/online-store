import 'dotenv/config';
import app from './app.js';
import {
  connectDatabases,
  closeDatabases,
} from './config/database.js';

const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    await connectDatabases();

    const server = app.listen(PORT, () => {
      console.log(`Backend API running at http://localhost:${PORT}`);
    });

    async function shutdown() {
      console.log('Shutting down server...');

      server.close(async () => {
        await closeDatabases();
        process.exit(0);
      });
    }

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error('Failed to start API:', error.message);
    await closeDatabases();
    process.exit(1);
  }
}

startServer();
