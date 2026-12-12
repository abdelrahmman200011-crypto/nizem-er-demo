import 'dotenv/config';
process.env.TZ = process.env.TZ || 'Africa/Cairo';

const { createApp } = await import('./app.js');
const { startScheduler } = await import('./lib/backup.js');
const { runMigrations } = await import('./lib/migrations.js');
await runMigrations();

const port = Number(process.env.PORT || 4000);
createApp().listen(port, () => {
  console.log(`Nizem ER يعمل على http://localhost:${port}`);
  startScheduler();
});
