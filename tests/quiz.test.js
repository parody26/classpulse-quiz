const test = require("node:test");
const assert = require("node:assert/strict");
const { SAMPLE_QUESTIONS } = require("../data/questions");
const { computeLeaderboard, getTopScorers } = require("../lib/quizEngine");
const { createQuizApp } = require("../server");

test("SAMPLE_QUESTIONS has 10 MCQs with 3 options each", () => {
  assert.equal(SAMPLE_QUESTIONS.length, 10);
  for (const q of SAMPLE_QUESTIONS) {
    assert.equal(typeof q.question, "string");
    assert.ok(q.question.length > 0);
    assert.equal(q.options.length, 3);
    assert.ok(Number.isInteger(q.correctIndex));
    assert.ok(q.correctIndex >= 0 && q.correctIndex < 3);
  }
});

test("computeLeaderboard prioritizes accuracy first, then time taken, and caps top scorers at 10", () => {
  const durationMs = 120_000;
  const allCorrect = SAMPLE_QUESTIONS.map((q) => q.correctIndex);
  const nineCorrect = allCorrect.map((ans, i) => (i === 0 ? (ans + 1) % 3 : ans));
  const eightCorrect = allCorrect.map((ans, i) => (i < 2 ? (ans + 1) % 3 : ans));

  const participants = [];
  // Create 12 students with varying accuracies and times
  for (let i = 0; i < 10; i++) {
    participants.push({
      id: `s-${i}`,
      name: `Student ${i}`,
      joinedAt: 1000 + i,
      answers: eightCorrect,
      submitted: true,
      submittedAt: 5000 + i * 1000,
      timeTakenMs: 30_000 + i * 2000
    });
  }

  // Slower student with HIGHER accuracy (9/10 in 95s) must beat faster 8/10 students (30s)
  participants.push({
    id: "accurate-slow",
    name: "Accurate Slow",
    joinedAt: 2000,
    answers: nineCorrect,
    submitted: true,
    submittedAt: 96_000,
    timeTakenMs: 95_000
  });

  // Two students with 10/10: faster one must rank #1, slower one #2
  participants.push({
    id: "perfect-slower",
    name: "Perfect Slower",
    joinedAt: 2001,
    answers: allCorrect,
    submitted: true,
    submittedAt: 61_000,
    timeTakenMs: 60_000
  });
  participants.push({
    id: "perfect-faster",
    name: "Perfect Faster",
    joinedAt: 2002,
    answers: allCorrect,
    submitted: true,
    submittedAt: 41_000,
    timeTakenMs: 40_000
  });

  const fullBoard = computeLeaderboard(participants, SAMPLE_QUESTIONS, durationMs);
  assert.equal(fullBoard.length, 13);

  assert.equal(fullBoard[0].name, "Perfect Faster");
  assert.equal(fullBoard[0].rank, 1);
  assert.equal(fullBoard[1].name, "Perfect Slower");
  assert.equal(fullBoard[1].rank, 2);
  assert.equal(fullBoard[2].name, "Accurate Slow");
  assert.equal(fullBoard[2].rank, 3);
  assert.equal(fullBoard[3].name, "Student 0");
  assert.equal(fullBoard[3].rank, 4);

  const top10 = getTopScorers(fullBoard, 10);
  assert.equal(top10.length, 10);
  assert.equal(top10[9].name, "Student 6");
});

test("Full quiz HTTP lifecycle enforces teacher-only start and scores students properly", async () => {
  const { server, clearQuizTimer } = createQuizApp({ teacherPasscode: "SECRET99" });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated / student attempt to start quiz is rejected
    const unauthStart = await fetch(`${baseUrl}/api/teacher/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ durationSeconds: 60 })
    });
    assert.equal(unauthStart.status, 401);

    // 2. Wrong teacher passcode is rejected
    const badLogin = await fetch(`${baseUrl}/api/teacher/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "WRONG" })
    });
    assert.equal(badLogin.status, 403);

    // 3. Teacher logs in
    const loginRes = await fetch(`${baseUrl}/api/teacher/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "SECRET99" })
    });
    assert.equal(loginRes.status, 200);
    const { teacherToken } = await loginRes.json();
    assert.ok(teacherToken);

    // 4. Two students join with name only
    const joinA = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Alice" })
    }).then((r) => r.json());

    const joinB = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bob" })
    }).then((r) => r.json());

    assert.equal(joinA.state.status, "waiting");
    assert.equal(joinA.state.questions.length, 0);

    // 5. Teacher starts the quiz
    const startRes = await fetch(`${baseUrl}/api/teacher/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ durationSeconds: 120 })
    });
    assert.equal(startRes.status, 200);

    // 6. Students see 10 questions with 3 options and NO correctIndex leaked
    const aliceMe = await fetch(`${baseUrl}/api/student/me`, {
      headers: { "x-student-token": joinA.studentToken }
    }).then((r) => r.json());
    assert.equal(aliceMe.status, "running");
    assert.equal(aliceMe.questions.length, 10);
    assert.equal(aliceMe.questions[0].options.length, 3);
    assert.equal("correctIndex" in aliceMe.questions[0], false);

    // 7. Alice answers all 10 correctly and submits; Bob answers 8 correctly and does not submit before end
    for (let i = 0; i < 10; i++) {
      await fetch(`${baseUrl}/api/student/answer`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-student-token": joinA.studentToken
        },
        body: JSON.stringify({
          questionIndex: i,
          optionIndex: SAMPLE_QUESTIONS[i].correctIndex
        })
      });
    }
    await fetch(`${baseUrl}/api/student/submit`, {
      method: "POST",
      headers: { "x-student-token": joinA.studentToken }
    });

    for (let i = 0; i < 8; i++) {
      await fetch(`${baseUrl}/api/student/answer`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-student-token": joinB.studentToken
        },
        body: JSON.stringify({
          questionIndex: i,
          optionIndex: SAMPLE_QUESTIONS[i].correctIndex
        })
      });
    }

    // 8. Teacher ends quiz -> Top scorers and student ranks/scores are revealed
    const endRes = await fetch(`${baseUrl}/api/teacher/end`, {
      method: "POST",
      headers: { "x-teacher-token": teacherToken }
    }).then((r) => r.json());

    assert.equal(endRes.status, "ended");
    assert.equal(endRes.topScorers.length, 2);
    assert.equal(endRes.topScorers[0].name, "Alice");
    assert.equal(endRes.topScorers[0].rank, 1);
    assert.equal(endRes.topScorers[0].correctCount, 10);
    assert.equal(endRes.topScorers[1].name, "Bob");
    assert.equal(endRes.topScorers[1].rank, 2);
    assert.equal(endRes.topScorers[1].correctCount, 8);

    const aliceFinal = await fetch(`${baseUrl}/api/student/me`, {
      headers: { "x-student-token": joinA.studentToken }
    }).then((r) => r.json());
    assert.equal(aliceFinal.result.rank, 1);
    assert.equal(aliceFinal.result.correctCount, 10);
    assert.equal(aliceFinal.result.accuracyPercent, 100);

    const bobFinal = await fetch(`${baseUrl}/api/student/me`, {
      headers: { "x-student-token": joinB.studentToken }
    }).then((r) => r.json());
    assert.equal(bobFinal.result.rank, 2);
    assert.equal(bobFinal.result.correctCount, 8);
    assert.equal(bobFinal.result.accuracyPercent, 80);

    // 9. Reset quiz back to waiting
    const resetRes = await fetch(`${baseUrl}/api/teacher/reset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ durationSeconds: 180 })
    }).then((r) => r.json());
    assert.equal(resetRes.status, "waiting");
    assert.equal(resetRes.participants.length, 0);
  } finally {
    clearQuizTimer();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Quiz automatically ends when timer expires and ranks tie-broken by time taken", async () => {
  const { server, clearQuizTimer } = createQuizApp({
    teacherPasscode: "TIMER1",
    minDurationSeconds: 1
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const { teacherToken } = await fetch(`${baseUrl}/api/teacher/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "TIMER1" })
    }).then((r) => r.json());

    const fastStudent = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Fast Sam" })
    }).then((r) => r.json());

    const timeoutStudent = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Timeout Pat" })
    }).then((r) => r.json());

    await fetch(`${baseUrl}/api/teacher/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ durationSeconds: 1 })
    });

    // Both answer Q1 correctly; Fast Sam submits immediately, Timeout Pat lets timer expire
    await fetch(`${baseUrl}/api/student/answer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-student-token": fastStudent.studentToken
      },
      body: JSON.stringify({ questionIndex: 0, optionIndex: SAMPLE_QUESTIONS[0].correctIndex })
    });
    await fetch(`${baseUrl}/api/student/submit`, {
      method: "POST",
      headers: { "x-student-token": fastStudent.studentToken }
    });

    await fetch(`${baseUrl}/api/student/answer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-student-token": timeoutStudent.studentToken
      },
      body: JSON.stringify({ questionIndex: 0, optionIndex: SAMPLE_QUESTIONS[0].correctIndex })
    });

    // Wait just over 1s for automatic server timer expiration
    await new Promise((resolve) => setTimeout(resolve, 1250));

    const teacherFinal = await fetch(`${baseUrl}/api/teacher/state`, {
      headers: { "x-teacher-token": teacherToken }
    }).then((r) => r.json());

    assert.equal(teacherFinal.status, "ended");
    assert.equal(teacherFinal.topScorers.length, 2);
    assert.equal(teacherFinal.topScorers[0].name, "Fast Sam");
    assert.equal(teacherFinal.topScorers[0].rank, 1);
    assert.equal(teacherFinal.topScorers[1].name, "Timeout Pat");
    assert.equal(teacherFinal.topScorers[1].rank, 2);
  } finally {
    clearQuizTimer();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Global server supports health check, CORS preflight, and optional teacherLocalOnly guard", async () => {
  const { server, clearQuizTimer } = createQuizApp({
    teacherPasscode: "GLOBAL1",
    teacherLocalOnly: true
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.status, "waiting");

    const preflight = await fetch(`${baseUrl}/api/student/join`, {
      method: "OPTIONS",
      headers: { Origin: "https://student-quiz.vercel.app" }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");

    // Forwarded request to teacher portal is blocked when teacherLocalOnly is true
    const proxiedTeacher = await fetch(`${baseUrl}/api/teacher/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.10"
      },
      body: JSON.stringify({ passcode: "GLOBAL1" })
    });
    assert.equal(proxiedTeacher.status, 403);

    // Forwarded request to student join still works
    const proxiedStudent = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.10"
      },
      body: JSON.stringify({ name: "Remote Student" })
    });
    assert.equal(proxiedStudent.status, 201);
  } finally {
    clearQuizTimer();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("teacherOnlyPortal strictly serves teacher portal at / and disables student UI pages", async () => {
  const { server, clearQuizTimer } = createQuizApp({
    teacherPasscode: "RENDER1",
    teacherOnlyPortal: true,
    studentPortalUrl: "https://classpulse-quiz.vercel.app"
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const rootHtml = await fetch(`${baseUrl}/`).then((r) => r.text());
    assert.ok(rootHtml.includes("Teacher Control Deck"));
    assert.ok(!rootHtml.includes("Join Classroom Quiz"));

    const indexHtml = await fetch(`${baseUrl}/index.html`).then((r) => r.text());
    assert.ok(indexHtml.includes("Teacher Control Deck"));

    const studentScript = await fetch(`${baseUrl}/js/student.js`);
    assert.equal(studentScript.status, 404);

    const configScript = await fetch(`${baseUrl}/js/config.js`).then((r) => r.text());
    assert.ok(configScript.includes("https://classpulse-quiz.vercel.app"));
    assert.ok(configScript.includes('"teacherOnlyPortal":true'));

    // Student API endpoints remain active for the Vercel frontend
    const joinRes = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Vercel Student" })
    });
    assert.equal(joinRes.status, 201);
  } finally {
    clearQuizTimer();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Teacher can update questions and answer key before quiz starts and restore defaults", async () => {
  const { server, clearQuizTimer } = createQuizApp({ teacherPasscode: "EDIT123" });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const { teacherToken } = await fetch(`${baseUrl}/api/teacher/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "EDIT123" })
    }).then((r) => r.json());

    // Student joins while waiting (initially 10 questions)
    const student = await fetch(`${baseUrl}/api/student/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Maya" })
    }).then((r) => r.json());
    assert.equal(student.state.questionCount, 10);

    // Invalid question payload is rejected
    const badUpdate = await fetch(`${baseUrl}/api/teacher/questions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({
        questions: [{ topic: "Math", question: "2+2?", options: ["3", "4", ""], correctIndex: 1 }]
      })
    });
    assert.equal(badUpdate.status, 400);

    // Valid custom 2-question quiz with updated answer key
    const customQuestions = [
      {
        topic: "Math",
        question: "What is 6 x 7?",
        options: ["36", "42", "48"],
        correctIndex: 1
      },
      {
        topic: "Science",
        question: "What is H2O commonly known as?",
        options: ["Salt", "Oxygen", "Water"],
        correctIndex: 2
      }
    ];

    const saveRes = await fetch(`${baseUrl}/api/teacher/questions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ questions: customQuestions })
    });
    assert.equal(saveRes.status, 200);
    const savedState = await saveRes.json();
    assert.equal(savedState.questions.length, 2);
    assert.equal(savedState.questions[0].question, "What is 6 x 7?");
    assert.equal(savedState.questions[1].correctIndex, 2);

    // Teacher starts quiz -> student gets updated 2 questions and cannot edit during run
    await fetch(`${baseUrl}/api/teacher/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ durationSeconds: 60 })
    });

    const editDuringRun = await fetch(`${baseUrl}/api/teacher/questions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ questions: customQuestions })
    });
    assert.equal(editDuringRun.status, 400);

    const mayaState = await fetch(`${baseUrl}/api/student/me`, {
      headers: { "x-student-token": student.studentToken }
    }).then((r) => r.json());
    assert.equal(mayaState.questions.length, 2);
    assert.equal(mayaState.questions[0].question, "What is 6 x 7?");
    assert.equal("correctIndex" in mayaState.questions[0], false);

    // Maya answers both using the custom answer key (1, 2)
    await fetch(`${baseUrl}/api/student/answer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-student-token": student.studentToken
      },
      body: JSON.stringify({ questionIndex: 0, optionIndex: 1 })
    });
    await fetch(`${baseUrl}/api/student/answer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-student-token": student.studentToken
      },
      body: JSON.stringify({ questionIndex: 1, optionIndex: 2 })
    });
    await fetch(`${baseUrl}/api/student/submit`, {
      method: "POST",
      headers: { "x-student-token": student.studentToken }
    });

    await fetch(`${baseUrl}/api/teacher/end`, {
      method: "POST",
      headers: { "x-teacher-token": teacherToken }
    });

    const mayaResult = await fetch(`${baseUrl}/api/student/me`, {
      headers: { "x-student-token": student.studentToken }
    }).then((r) => r.json());
    assert.equal(mayaResult.result.correctCount, 2);
    assert.equal(mayaResult.result.totalQuestions, 2);
    assert.equal(mayaResult.result.accuracyPercent, 100);

    // Reset session and restore default 10 sample questions
    await fetch(`${baseUrl}/api/teacher/reset`, {
      method: "POST",
      headers: { "x-teacher-token": teacherToken }
    });
    const restored = await fetch(`${baseUrl}/api/teacher/questions/reset`, {
      method: "POST",
      headers: { "x-teacher-token": teacherToken }
    }).then((r) => r.json());
    assert.equal(restored.questions.length, 10);
  } finally {
    clearQuizTimer();
    await new Promise((resolve) => server.close(resolve));
  }
});
