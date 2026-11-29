import { createApp } from './app.js';

const port = Number(process.env.PORT || 3000);
const app = createApp();

app.listen(port, '0.0.0.0', () => {
  console.log(`[R.U.B.I. 3.0] Server running on http://localhost:${port}`);
});
