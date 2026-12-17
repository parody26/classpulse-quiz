# ClassPulse Quiz Portal

A live classroom MCQ quiz web app with separate **Student** and **Teacher** portals, real-time WebSocket sync (with automatic REST polling fallback), and global deployment support.

## Features
- **Teacher-Only Start Control**: Protected by `TEACHER_PASSCODE` (`TEACHER123` by default). Students cannot start the quiz or navigate to the teacher portal from the student UI.
- **10 Sample MCQs (3 Options Each)**: Defined in `data/questions.js`; correct answers stay hidden on the server until time ends.
- **Name-Only Student Portal**: Students enter only their name to join, wait in the live lobby, answer questions with automatic response saving, and submit (or auto-save when the timer expires).
- **Accuracy-First, Time-Second Ranking**:
  - **Teacher Portal (`/teacher`)**: Shows the **Top 10 Scorers** (podium + ranked table), class KPIs, and CSV export once time is over.
  - **Student Portal (`/`)**: Shows each student's **Rank**, **Score**, **Accuracy**, **Time Taken**, and a full question-by-question answer review once time is over.

## Running Locally
```bash
npm install
npm start
```
- Student Portal: `http://localhost:3000/`
- Teacher Portal: `http://localhost:3000/teacher` (Default passcode: `TEACHER123`)

## Global Deployment Options

### Option A: All-in-One Global Cloud Hosting (Recommended)
Deploy this repository to any Node.js host with WebSocket support (**Render** via `render.yaml`, **Railway**, **Fly.io**, or **Docker** via `Dockerfile`):
1. Set environment variable `TEACHER_PASSCODE` to a strong secret passcode.
2. Share `https://your-app.onrender.com/` with students anywhere in the world.
3. Open `https://your-app.onrender.com/teacher` yourself and sign in with your passcode.

### Option B: Student Portal on Vercel + Global Backend (or Local Teacher)
1. Deploy the Node backend (`server.js`) to Render / Railway / Fly.io (or expose your local server with `TEACHER_LOCAL_ONLY=true` behind an HTTPS tunnel).
2. Deploy this repo to **Vercel** (`vercel.json` runs `npm run build:vercel` to output a student-only bundle in `dist-student/` without `teacher.html`):
   - Set Vercel environment variable `QUIZ_API_BASE` to your backend URL (e.g. `https://your-quiz-server.onrender.com`).
3. Students use your Vercel URL (`https://your-quiz.vercel.app/`). You can open the Teacher Portal locally at `http://localhost:3000/teacher?api=https://your-quiz-server.onrender.com` (or directly on your backend `/teacher`).

## Running Tests
```bash
npm test
```
