const crypto = require("crypto");
const http = require("http");
const path = require("path");
const express = require("express");
const { WebSocketServer } = require("ws");
const { SAMPLE_QUESTIONS } = require("./data/questions");
const {
  computeLeaderboard,
  getTopScorers,
  sanitizeQuestionsForStudent,
  cloneQuestions,
  validateAndNormalizeQuestions
} = require("./lib/quizEngine");

function createQuizApp(options = {}) {
  const teacherPasscode = String(
    options.teacherPasscode || process.env.TEACHER_PASSCODE || "TEACHER123"
  );
  const defaultQuestions = cloneQuestions(options.questions || SAMPLE_QUESTIONS);
  let questions = cloneQuestions(defaultQuestions);
  const minDurationSeconds = Number.isFinite(options.minDurationSeconds)
    ? options.minDurationSeconds
    : 15;
  const corsOriginRaw = options.corsOrigin ?? process.env.CORS_ORIGIN ?? "*";
  const allowedOrigins = corsOriginRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const teacherLocalOnly =
    options.teacherLocalOnly ?? process.env.TEACHER_LOCAL_ONLY === "true";
  const teacherOnlyPortal =
    options.teacherOnlyPortal ??
    (process.env.TEACHER_ONLY_PORTAL === "true" ||
      (process.env.RENDER === "true" && process.env.TEACHER_ONLY_PORTAL !== "false"));
  const studentPortalUrl = String(
    options.studentPortalUrl ?? process.env.STUDENT_PORTAL_URL ?? ""
  )
    .trim()
    .replace(/\/+$/, "");

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());

  // Cross-origin support so Student Portal on Vercel (or any origin) can talk to this backend
  app.use((req, res, next) => {
    const reqOrigin = req.headers.origin;
    if (allowedOrigins.includes("*")) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    } else if (reqOrigin && allowedOrigins.includes(reqOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", reqOrigin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, x-teacher-token, x-student-token"
    );
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    next();
  });

  function isLoopbackRequest(req) {
    const forwardedFor = req.headers["x-forwarded-for"];
    if (forwardedFor) return false;
    const ip = req.socket?.remoteAddress || req.ip || "";
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
  }

  function guardTeacherLocalOnly(req, res, next) {
    if (teacherLocalOnly && !isLoopbackRequest(req)) {
      return res.status(403).json({
        error: "Teacher portal is restricted to localhost on this server."
      });
    }
    next();
  }

  app.use("/api/teacher", guardTeacherLocalOnly);
  app.get("/teacher", guardTeacherLocalOnly, (_req, res) => {
    res.sendFile(path.join(__dirname, "public", "teacher.html"));
  });
  app.get("/teacher.html", guardTeacherLocalOnly, (_req, res) => {
    res.sendFile(path.join(__dirname, "public", "teacher.html"));
  });

  app.get("/js/config.js", (_req, res) => {
    res.type("application/javascript");
    res.send(
      `window.QUIZ_CONFIG = window.QUIZ_CONFIG || ${JSON.stringify({
        apiBaseUrl: "",
        studentPortalUrl,
        teacherOnlyPortal
      })};\n`
    );
  });

  if (teacherOnlyPortal) {
    const serveTeacherPortal = (_req, res) => {
      res.sendFile(path.join(__dirname, "public", "teacher.html"));
    };
    app.get("/", guardTeacherLocalOnly, serveTeacherPortal);
    app.get("/index.html", guardTeacherLocalOnly, serveTeacherPortal);
    app.get("/js/student.js", (_req, res) => {
      res.status(404).type("text/plain").send("Student portal is disabled on this host.");
    });
  }

  app.use(express.static(path.join(__dirname, "public")));

  // In-memory quiz session state
  const state = {
    sessionId: crypto.randomUUID(),
    status: "waiting", // "waiting" | "running" | "ended"
    durationSeconds: 180,
    startedAt: null,
    endsAt: null,
    endedAt: null,
    participants: new Map(), // id -> student object
    tokenToStudentId: new Map(), // studentToken -> id
    teacherTokens: new Set(),
    leaderboard: []
  };

  let quizTimer = null;
  let wss = null;

  function clearQuizTimer() {
    if (quizTimer) {
      clearTimeout(quizTimer);
      quizTimer = null;
    }
  }

  function getRemainingMs() {
    if (state.status !== "running" || !state.endsAt) {
      return state.status === "waiting" ? state.durationSeconds * 1000 : 0;
    }
    return Math.max(0, state.endsAt - Date.now());
  }

  function endQuiz() {
    if (state.status !== "running") return;
    clearQuizTimer();

    const now = Date.now();
    state.status = "ended";
    state.endedAt = now;

    const durationMs = state.durationSeconds * 1000;
    const elapsedAtEndMs = Math.min(durationMs, Math.max(0, now - state.startedAt));

    for (const student of state.participants.values()) {
      if (!student.submitted) {
        student.timeTakenMs = elapsedAtEndMs;
      }
    }

    state.leaderboard = computeLeaderboard(
      Array.from(state.participants.values()),
      questions,
      durationMs
    );

    broadcastState();
  }

  function autoEndIfExpired() {
    if (state.status === "running" && state.endsAt && Date.now() >= state.endsAt) {
      endQuiz();
    }
  }

  function buildPublicLobbyState() {
    return {
      sessionId: state.sessionId,
      status: state.status,
      durationSeconds: state.durationSeconds,
      questionCount: questions.length,
      participantCount: state.participants.size,
      startedAt: state.startedAt,
      endsAt: state.endsAt,
      remainingMs: getRemainingMs(),
      serverTime: Date.now()
    };
  }

  function buildStudentState(student) {
    const base = buildPublicLobbyState();
    const isEnded = state.status === "ended";
    const isRunning = state.status === "running";

    const payload = {
      ...base,
      role: "student",
      student: {
        id: student.id,
        name: student.name,
        answers: student.answers,
        answeredCount: student.answers.filter((a) => Number.isInteger(a)).length,
        submitted: student.submitted,
        submittedAt: student.submittedAt,
        timeTakenMs: student.timeTakenMs
      },
      questions: isRunning || isEnded ? sanitizeQuestionsForStudent(questions, isEnded) : []
    };

    if (isEnded) {
      const rankRecord = state.leaderboard.find((entry) => entry.id === student.id);
      if (rankRecord) {
        payload.result = {
          rank: rankRecord.rank,
          totalParticipants: state.leaderboard.length,
          correctCount: rankRecord.correctCount,
          answeredCount: rankRecord.answeredCount,
          totalQuestions: rankRecord.totalQuestions,
          accuracyPercent: rankRecord.accuracyPercent,
          timeTakenMs: rankRecord.timeTakenMs,
          submitted: rankRecord.submitted,
          breakdown: rankRecord.breakdown
        };
      }
    }

    return payload;
  }

  function buildTeacherState() {
    const base = buildPublicLobbyState();
    const participantsList = Array.from(state.participants.values()).map((s) => ({
      id: s.id,
      name: s.name,
      joinedAt: s.joinedAt,
      answeredCount: s.answers.filter((a) => Number.isInteger(a)).length,
      submitted: s.submitted,
      timeTakenMs: s.timeTakenMs
    }));

    const submittedCount = participantsList.filter((p) => p.submitted).length;

    const payload = {
      ...base,
      role: "teacher",
      submittedCount,
      participants: participantsList,
      questions
    };

    if (state.status === "ended") {
      const total = state.leaderboard.length;
      const avgAccuracy =
        total > 0
          ? Math.round(
              state.leaderboard.reduce((acc, r) => acc + r.accuracyPercent, 0) / total
            )
          : 0;
      const avgTimeMs =
        total > 0
          ? Math.round(
              state.leaderboard.reduce((acc, r) => acc + r.timeTakenMs, 0) / total
            )
          : 0;

      payload.topScorers = getTopScorers(state.leaderboard, 10);
      payload.stats = {
        totalParticipants: total,
        submittedCount,
        averageAccuracyPercent: avgAccuracy,
        averageTimeMs: avgTimeMs
      };
    }

    return payload;
  }

  function sendWsJson(ws, data) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  function broadcastState() {
    if (!wss) return;
    for (const client of wss.clients) {
      if (client.readyState !== client.OPEN) continue;
      if (client.quizRole === "teacher" && state.teacherTokens.has(client.quizToken)) {
        sendWsJson(client, { type: "state", payload: buildTeacherState() });
      } else if (client.quizRole === "student") {
        const studentId = state.tokenToStudentId.get(client.quizToken);
        const student = studentId ? state.participants.get(studentId) : null;
        if (student) {
          sendWsJson(client, { type: "state", payload: buildStudentState(student) });
        } else {
          sendWsJson(client, { type: "state", payload: buildPublicLobbyState() });
        }
      } else {
        sendWsJson(client, { type: "state", payload: buildPublicLobbyState() });
      }
    }
  }

  // Auth middleware helpers
  function requireTeacher(req, res, next) {
    const token = req.headers["x-teacher-token"];
    if (!token || !state.teacherTokens.has(token)) {
      return res.status(401).json({
        error: "Teacher authorization required. Only the teacher can perform this action."
      });
    }
    next();
  }

  function requireStudent(req, res, next) {
    const token = req.headers["x-student-token"];
    const studentId = token ? state.tokenToStudentId.get(token) : null;
    const student = studentId ? state.participants.get(studentId) : null;
    if (!student) {
      return res.status(401).json({
        error: "Student session not found. Please enter your name to join."
      });
    }
    req.student = student;
    next();
  }

  // Health check & public state endpoint
  app.get("/api/health", (_req, res) => {
    autoEndIfExpired();
    res.json({
      ok: true,
      status: state.status,
      participants: state.participants.size,
      serverTime: Date.now()
    });
  });

  app.get("/api/quiz/status", (_req, res) => {
    autoEndIfExpired();
    res.json(buildPublicLobbyState());
  });

  // Teacher API
  app.post("/api/teacher/login", (req, res) => {
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    if (!passcode || passcode !== teacherPasscode) {
      return res.status(403).json({ error: "Invalid teacher passcode." });
    }
    const token = crypto.randomBytes(24).toString("hex");
    state.teacherTokens.add(token);
    res.json({
      teacherToken: token,
      state: buildTeacherState()
    });
  });

  app.get("/api/teacher/state", requireTeacher, (_req, res) => {
    autoEndIfExpired();
    res.json(buildTeacherState());
  });

  function applyUpdatedQuestions(newQuestions) {
    questions = cloneQuestions(newQuestions);
    for (const student of state.participants.values()) {
      student.answers = Array(questions.length).fill(null);
      student.submitted = false;
      student.submittedAt = null;
      student.timeTakenMs = null;
    }
    broadcastState();
  }

  app.post("/api/teacher/questions", requireTeacher, (req, res) => {
    if (state.status !== "waiting") {
      return res.status(400).json({
        error: "Questions can only be edited while waiting to start. Reset the session first."
      });
    }
    const validation = validateAndNormalizeQuestions(req.body?.questions);
    if (validation.error) {
      return res.status(400).json({ error: validation.error });
    }
    applyUpdatedQuestions(validation.questions);
    res.json(buildTeacherState());
  });

  app.post("/api/teacher/questions/reset", requireTeacher, (_req, res) => {
    if (state.status !== "waiting") {
      return res.status(400).json({
        error: "Questions can only be reset while waiting to start. Reset the session first."
      });
    }
    applyUpdatedQuestions(defaultQuestions);
    res.json(buildTeacherState());
  });

  app.post("/api/teacher/start", requireTeacher, (req, res) => {
    if (state.status !== "waiting") {
      return res.status(400).json({
        error:
          state.status === "running"
            ? "Quiz is already running."
            : "Quiz has already ended. Reset to start a new session."
      });
    }

    const requestedDuration = Number(req.body?.durationSeconds);
    if (Number.isFinite(requestedDuration)) {
      if (requestedDuration < minDurationSeconds || requestedDuration > 3600) {
        return res.status(400).json({
          error: `Duration must be between ${minDurationSeconds} and 3600 seconds.`
        });
      }
      state.durationSeconds = Math.round(requestedDuration);
    }

    const now = Date.now();
    const durationMs = state.durationSeconds * 1000;
    state.status = "running";
    state.startedAt = now;
    state.endsAt = now + durationMs;
    state.endedAt = null;
    state.leaderboard = [];

    clearQuizTimer();
    quizTimer = setTimeout(endQuiz, durationMs);
    if (typeof quizTimer.unref === "function") {
      quizTimer.unref();
    }

    broadcastState();
    res.json(buildTeacherState());
  });

  app.post("/api/teacher/end", requireTeacher, (_req, res) => {
    if (state.status !== "running") {
      return res.status(400).json({ error: "Quiz is not currently running." });
    }
    endQuiz();
    res.json(buildTeacherState());
  });

  app.post("/api/teacher/reset", requireTeacher, (req, res) => {
    clearQuizTimer();
    const requestedDuration = Number(req.body?.durationSeconds);
    if (
      Number.isFinite(requestedDuration) &&
      requestedDuration >= 15 &&
      requestedDuration <= 3600
    ) {
      state.durationSeconds = Math.round(requestedDuration);
    }

    state.sessionId = crypto.randomUUID();
    state.status = "waiting";
    state.startedAt = null;
    state.endsAt = null;
    state.endedAt = null;
    state.participants.clear();
    state.tokenToStudentId.clear();
    state.leaderboard = [];

    broadcastState();
    res.json(buildTeacherState());
  });

  // Student API
  app.post("/api/student/join", (req, res) => {
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const normalizedName = rawName.replace(/\s+/g, " ");

    if (!normalizedName || normalizedName.length < 1 || normalizedName.length > 40) {
      return res
        .status(400)
        .json({ error: "Please enter a valid name (1 to 40 characters)." });
    }

    if (state.status === "ended") {
      return res.status(409).json({
        error: "This quiz has already ended. Please wait for your teacher to start a new session."
      });
    }

    const id = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString("hex");
    const student = {
      id,
      token,
      name: normalizedName,
      joinedAt: Date.now(),
      answers: Array(questions.length).fill(null),
      submitted: false,
      submittedAt: null,
      timeTakenMs: null
    };

    state.participants.set(id, student);
    state.tokenToStudentId.set(token, id);

    broadcastState();
    res.status(201).json({
      studentToken: token,
      state: buildStudentState(student)
    });
  });

  app.get("/api/student/me", requireStudent, (req, res) => {
    res.json(buildStudentState(req.student));
  });

  app.post("/api/student/answer", requireStudent, (req, res) => {
    if (state.status !== "running") {
      return res.status(400).json({ error: "Quiz is not currently accepting answers." });
    }
    if (req.student.submitted) {
      return res.status(400).json({ error: "Your quiz has already been submitted." });
    }

    const questionIndex = Number(req.body?.questionIndex);
    const optionIndex = Number(req.body?.optionIndex);

    if (
      !Number.isInteger(questionIndex) ||
      questionIndex < 0 ||
      questionIndex >= questions.length
    ) {
      return res.status(400).json({ error: "Invalid question index." });
    }

    const maxOptions = questions[questionIndex].options.length;
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= maxOptions) {
      return res.status(400).json({ error: "Invalid option index." });
    }

    req.student.answers[questionIndex] = optionIndex;
    broadcastState();
    res.json(buildStudentState(req.student));
  });

  app.post("/api/student/submit", requireStudent, (req, res) => {
    if (state.status !== "running") {
      return res.status(400).json({ error: "Quiz is not currently running." });
    }
    if (req.student.submitted) {
      return res.json(buildStudentState(req.student));
    }

    const now = Date.now();
    const durationMs = state.durationSeconds * 1000;
    req.student.submitted = true;
    req.student.submittedAt = now;
    req.student.timeTakenMs = Math.min(durationMs, Math.max(0, now - state.startedAt));

    broadcastState();
    res.json(buildStudentState(req.student));
  });

  const server = http.createServer(app);
  wss = new WebSocketServer({ server });

  wss.on("connection", (ws) => {
    ws.isAlive = true;
    ws.quizRole = "guest";
    ws.quizToken = null;
    autoEndIfExpired();
    sendWsJson(ws, { type: "state", payload: buildPublicLobbyState() });

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === "auth") {
          autoEndIfExpired();
          if (msg.role === "teacher" && state.teacherTokens.has(msg.token)) {
            ws.quizRole = "teacher";
            ws.quizToken = msg.token;
            sendWsJson(ws, { type: "state", payload: buildTeacherState() });
          } else if (msg.role === "student") {
            const studentId = state.tokenToStudentId.get(msg.token);
            const student = studentId ? state.participants.get(studentId) : null;
            if (student) {
              ws.quizRole = "student";
              ws.quizToken = msg.token;
              sendWsJson(ws, { type: "state", payload: buildStudentState(student) });
            }
          }
        }
      } catch {
        // Ignore malformed websocket frames
      }
    });
  });

  // Keep WebSockets alive across reverse proxies / cloud load balancers
  const wsHeartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 25_000);
  if (typeof wsHeartbeat.unref === "function") {
    wsHeartbeat.unref();
  }
  server.on("close", () => clearInterval(wsHeartbeat));

  return {
    app,
    server,
    wss,
    state,
    endQuiz,
    clearQuizTimer
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || "0.0.0.0";
  const { server } = createQuizApp();
  server.listen(port, host, () => {
    console.log(`Quiz Portal running on http://${host}:${port}`);
    console.log(`  Student Portal: http://localhost:${port}/`);
    console.log(`  Teacher Portal: http://localhost:${port}/teacher`);
    console.log(
      `  Teacher Passcode: ${process.env.TEACHER_PASSCODE || "TEACHER123"}`
    );
  });
}

module.exports = { createQuizApp };
