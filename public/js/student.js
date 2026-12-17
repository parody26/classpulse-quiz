import {
  apiFetch,
  createLiveSocket,
  escapeHtml,
  formatCountdown,
  formatDurationPrecise,
  statusLabel
} from "./common.js";

const STORAGE_KEY_TOKEN = "classpulse_student_token";
const STORAGE_KEY_SESSION = "classpulse_student_session";
const LETTERS = ["A", "B", "C"];

let studentToken = sessionStorage.getItem(STORAGE_KEY_TOKEN) || null;
let savedSessionId = sessionStorage.getItem(STORAGE_KEY_SESSION) || null;
let currentState = null;
let clockOffsetMs = 0; // serverTime - clientTime
let renderedQuestionKey = "";

const el = {
  statusPill: document.getElementById("status-pill"),
  statusText: document.getElementById("status-text"),

  viewJoin: document.getElementById("view-join"),
  viewWaiting: document.getElementById("view-waiting"),
  viewQuiz: document.getElementById("view-quiz"),
  viewSubmitted: document.getElementById("view-submitted"),
  viewResults: document.getElementById("view-results"),

  joinForm: document.getElementById("join-form"),
  studentNameInput: document.getElementById("student-name"),
  joinBtn: document.getElementById("join-btn"),
  joinError: document.getElementById("join-error"),
  joinQuestionCount: document.getElementById("join-question-count"),
  lobbyCountJoin: document.getElementById("lobby-count-join"),

  waitingStudentName: document.getElementById("waiting-student-name"),
  waitingQuestionCount: document.getElementById("waiting-question-count"),
  waitingDuration: document.getElementById("waiting-duration"),
  waitingParticipants: document.getElementById("waiting-participants"),

  hudStudentName: document.getElementById("hud-student-name"),
  hudAnswered: document.getElementById("hud-answered"),
  hudTotal: document.getElementById("hud-total"),
  saveIndicator: document.getElementById("save-indicator"),
  quizTimer: document.getElementById("quiz-timer"),
  quizProgressFill: document.getElementById("quiz-progress-fill"),
  qNav: document.getElementById("q-nav"),
  questionsContainer: document.getElementById("questions-container"),
  submitQuizBtn: document.getElementById("submit-quiz-btn"),
  submitConfirmBanner: document.getElementById("submit-confirm-banner"),
  submitConfirmText: document.getElementById("submit-confirm-text"),
  confirmSubmitYes: document.getElementById("confirm-submit-yes"),
  confirmSubmitNo: document.getElementById("confirm-submit-no"),

  submittedStudentName: document.getElementById("submitted-student-name"),
  submittedAnswered: document.getElementById("submitted-answered"),
  submittedTime: document.getElementById("submitted-time"),
  submittedRemaining: document.getElementById("submitted-remaining"),

  resultStudentName: document.getElementById("result-student-name"),
  resultMedal: document.getElementById("result-medal"),
  resultRank: document.getElementById("result-rank"),
  resultOutOf: document.getElementById("result-out-of"),
  resultScore: document.getElementById("result-score"),
  resultAccuracy: document.getElementById("result-accuracy"),
  resultTime: document.getElementById("result-time"),
  resultStatusSub: document.getElementById("result-status-sub"),
  reviewList: document.getElementById("review-list")
};

function clearStudentAuth() {
  studentToken = null;
  savedSessionId = null;
  sessionStorage.removeItem(STORAGE_KEY_TOKEN);
  sessionStorage.removeItem(STORAGE_KEY_SESSION);
}

function saveStudentAuth(token, sessionId) {
  studentToken = token;
  savedSessionId = sessionId;
  sessionStorage.setItem(STORAGE_KEY_TOKEN, token);
  sessionStorage.setItem(STORAGE_KEY_SESSION, sessionId);
}

function showOnlyView(viewEl) {
  for (const v of [
    el.viewJoin,
    el.viewWaiting,
    el.viewQuiz,
    el.viewSubmitted,
    el.viewResults
  ]) {
    v.classList.toggle("hidden", v !== viewEl);
  }
}

function getSyncedRemainingMs() {
  if (!currentState) return 0;
  if (currentState.status === "waiting") {
    return currentState.durationSeconds * 1000;
  }
  if (currentState.status !== "running" || !currentState.endsAt) {
    return 0;
  }
  const estimatedServerNow = Date.now() + clockOffsetMs;
  return Math.max(0, currentState.endsAt - estimatedServerNow);
}

function updateTopStatus(state) {
  el.statusPill.className = `status-pill ${state.status}`;
  el.statusText.textContent = statusLabel(state.status);
}

function updateTimers() {
  if (!currentState) return;
  const remainingMs = getSyncedRemainingMs();
  const formatted = formatCountdown(remainingMs);

  if (currentState.status === "running") {
    el.quizTimer.textContent = formatted;
    el.quizTimer.classList.remove("warn", "critical");
    if (remainingMs <= 10_000) {
      el.quizTimer.classList.add("critical");
    } else if (remainingMs <= 30_000) {
      el.quizTimer.classList.add("warn");
    }
    el.submittedRemaining.textContent = formatted;
  }
}

function renderQuestionsIfNeeded(state) {
  const key = `${state.sessionId}:${state.questions.length}`;
  if (renderedQuestionKey === key && el.questionsContainer.children.length > 0) {
    syncSelectedOptions(state.student.answers);
    return;
  }
  renderedQuestionKey = key;

  el.qNav.innerHTML = state.questions
    .map(
      (_q, idx) =>
        `<button type="button" class="q-pill" data-jump="${idx}">${idx + 1}</button>`
    )
    .join("");

  el.questionsContainer.innerHTML = state.questions
    .map(
      (q, qIndex) => `
      <article class="question-card" id="question-card-${qIndex}">
        <div class="question-header">
          <span class="q-number">Question ${qIndex + 1} of ${state.questions.length}</span>
          <span class="q-topic">${escapeHtml(q.topic || "General")}</span>
        </div>
        <h2 class="question-text">${escapeHtml(q.question)}</h2>
        <div class="options-list">
          ${q.options
            .map(
              (opt, optIndex) => `
              <button
                type="button"
                class="option-btn"
                data-q="${qIndex}"
                data-opt="${optIndex}"
              >
                <span class="option-letter">${LETTERS[optIndex]}</span>
                <span>${escapeHtml(opt)}</span>
              </button>
            `
            )
            .join("")}
        </div>
      </article>
    `
    )
    .join("");

  syncSelectedOptions(state.student.answers);
}

function syncSelectedOptions(answers) {
  const total = answers.length;
  const answeredCount = answers.filter((a) => Number.isInteger(a)).length;

  el.hudAnswered.textContent = String(answeredCount);
  el.hudTotal.textContent = String(total);
  const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
  el.quizProgressFill.style.width = `${pct}%`;

  const pills = el.qNav.querySelectorAll(".q-pill");
  pills.forEach((pill) => {
    const idx = Number(pill.dataset.jump);
    pill.classList.toggle("answered", Number.isInteger(answers[idx]));
  });

  const optButtons = el.questionsContainer.querySelectorAll(".option-btn");
  optButtons.forEach((btn) => {
    const qIdx = Number(btn.dataset.q);
    const optIdx = Number(btn.dataset.opt);
    btn.classList.toggle("selected", answers[qIdx] === optIdx);
  });
}

function renderResults(state) {
  const res = state.result;
  if (!res) return;

  el.resultStudentName.textContent = state.student.name;
  el.resultRank.textContent = `#${res.rank}`;
  el.resultOutOf.textContent = `out of ${res.totalParticipants} ${
    res.totalParticipants === 1 ? "student" : "students"
  }`;
  el.resultScore.textContent = `${res.correctCount} / ${res.totalQuestions}`;
  el.resultAccuracy.textContent = `${res.accuracyPercent}% Accuracy`;
  el.resultTime.textContent = formatDurationPrecise(res.timeTakenMs);
  el.resultStatusSub.textContent = res.submitted ? "Submitted on time" : "Auto-saved at time end";

  if (res.rank === 1) {
    el.resultMedal.textContent = "🏆";
  } else if (res.rank === 2) {
    el.resultMedal.textContent = "🥈";
  } else if (res.rank === 3) {
    el.resultMedal.textContent = "🥉";
  } else {
    el.resultMedal.textContent = "🎓";
  }

  el.reviewList.innerHTML = state.questions
    .map((q, idx) => {
      const item = res.breakdown[idx];
      const isCorrect = item?.isCorrect;
      const selectedIdx = item?.selectedIndex;
      const statusTag = isCorrect
        ? `<span class="tag tag-green">Correct</span>`
        : selectedIdx === null
        ? `<span class="tag tag-amber">Unanswered</span>`
        : `<span class="tag tag-rose">Incorrect</span>`;

      return `
        <article class="question-card" style="box-shadow: none">
          <div class="question-header">
            <span class="q-number">Question ${idx + 1} • ${escapeHtml(q.topic || "General")}</span>
            ${statusTag}
          </div>
          <h3 class="question-text" style="font-size: 15.5px">${escapeHtml(q.question)}</h3>
          <div class="options-list">
            ${q.options
              .map((opt, optIdx) => {
                const classes = ["option-btn"];
                if (optIdx === q.correctIndex) classes.push("correct");
                else if (optIdx === selectedIdx) classes.push("wrong");
                const marker =
                  optIdx === q.correctIndex
                    ? `<span class="tag tag-green" style="margin-left:auto">Correct Answer</span>`
                    : optIdx === selectedIdx
                    ? `<span class="tag tag-rose" style="margin-left:auto">Your Answer</span>`
                    : "";
                return `
                  <div class="${classes.join(" ")}" style="cursor: default">
                    <span class="option-letter">${LETTERS[optIdx]}</span>
                    <span>${escapeHtml(opt)}</span>
                    ${marker}
                  </div>
                `;
              })
              .join("")}
          </div>
        </article>
      `;
    })
    .join("");
}

function applyState(state) {
  if (Number.isFinite(state.serverTime)) {
    clockOffsetMs = state.serverTime - Date.now();
  }

  // If teacher started a brand new session, clear old student token
  if (studentToken && savedSessionId && state.sessionId !== savedSessionId) {
    clearStudentAuth();
    renderedQuestionKey = "";
  }

  currentState = state;
  updateTopStatus(state);

  // If this payload is only public lobby state (not authenticated as student)
  if (state.role !== "student" || !state.student) {
    el.joinQuestionCount.textContent = String(state.questionCount || 10);
    el.lobbyCountJoin.textContent = String(state.participantCount || 0);
    if (state.status === "ended") {
      el.joinError.textContent =
        "This quiz session has ended. Please wait for your teacher to start a new session.";
      el.joinError.classList.remove("hidden");
      el.joinBtn.disabled = true;
    } else {
      el.joinError.classList.add("hidden");
      el.joinBtn.disabled = false;
    }
    showOnlyView(el.viewJoin);
    return;
  }

  if (state.status === "waiting") {
    el.waitingStudentName.textContent = state.student.name;
    el.waitingQuestionCount.textContent = String(state.questionCount || 10);
    el.waitingDuration.textContent = formatCountdown(state.durationSeconds * 1000);
    el.waitingParticipants.textContent = String(state.participantCount);
    showOnlyView(el.viewWaiting);
  } else if (state.status === "running") {
    if (state.student.submitted) {
      el.submittedStudentName.textContent = state.student.name;
      el.submittedAnswered.textContent = `${state.student.answeredCount} / ${state.questionCount}`;
      el.submittedTime.textContent = formatDurationPrecise(state.student.timeTakenMs);
      showOnlyView(el.viewSubmitted);
      updateTimers();
    } else {
      el.hudStudentName.textContent = state.student.name;
      renderQuestionsIfNeeded(state);
      showOnlyView(el.viewQuiz);
      updateTimers();
    }
  } else if (state.status === "ended") {
    renderResults(state);
    showOnlyView(el.viewResults);
  }
}

async function fetchMyState() {
  if (studentToken) {
    const res = await apiFetch("/api/student/me", {
      headers: { "x-student-token": studentToken }
    });
    if (res.ok) {
      const data = await res.json();
      applyState(data);
      return;
    }
    clearStudentAuth();
  }
  const statusRes = await apiFetch("/api/quiz/status");
  if (statusRes.ok) {
    applyState(await statusRes.json());
  }
}

const socket = createLiveSocket({
  role: "student",
  getToken: () => studentToken,
  onState: applyState,
  onFallbackPoll: fetchMyState
});

// Join form submission
el.joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.joinError.classList.add("hidden");
  const name = el.studentNameInput.value.trim();
  if (!name) {
    el.joinError.textContent = "Please enter your name.";
    el.joinError.classList.remove("hidden");
    return;
  }

  el.joinBtn.disabled = true;
  el.joinBtn.textContent = "Joining...";
  try {
    const res = await apiFetch("/api/student/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Unable to join quiz.");
    }
    saveStudentAuth(data.studentToken, data.state.sessionId);
    applyState(data.state);
    socket.authenticate();
  } catch (err) {
    el.joinError.textContent = err.message;
    el.joinError.classList.remove("hidden");
  } finally {
    el.joinBtn.disabled = false;
    el.joinBtn.textContent = "Join Quiz";
  }
});

// Jump pills
el.qNav.addEventListener("click", (e) => {
  const pill = e.target.closest("[data-jump]");
  if (!pill) return;
  const idx = Number(pill.dataset.jump);
  const card = document.getElementById(`question-card-${idx}`);
  if (card) {
    card.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});

// Answer selection + instant autosave
el.questionsContainer.addEventListener("click", async (e) => {
  const btn = e.target.closest(".option-btn[data-q]");
  if (!btn || !currentState || currentState.status !== "running" || !studentToken) return;

  const questionIndex = Number(btn.dataset.q);
  const optionIndex = Number(btn.dataset.opt);

  // Optimistic update
  currentState.student.answers[questionIndex] = optionIndex;
  syncSelectedOptions(currentState.student.answers);
  el.saveIndicator.textContent = "Saving...";

  try {
    const res = await apiFetch("/api/student/answer", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-student-token": studentToken
      },
      body: JSON.stringify({ questionIndex, optionIndex })
    });
    const data = await res.json();
    if (res.ok) {
      el.saveIndicator.textContent = "Saved";
      applyState(data);
    } else {
      el.saveIndicator.textContent = "";
    }
  } catch {
    el.saveIndicator.textContent = "Retrying...";
  }
});

async function submitQuizNow() {
  if (!studentToken) return;
  el.submitConfirmBanner.classList.add("hidden");
  el.submitQuizBtn.disabled = true;
  el.submitQuizBtn.textContent = "Submitting...";

  try {
    const res = await apiFetch("/api/student/submit", {
      method: "POST",
      headers: { "x-student-token": studentToken }
    });
    const data = await res.json();
    if (res.ok) {
      applyState(data);
    }
  } finally {
    el.submitQuizBtn.disabled = false;
    el.submitQuizBtn.textContent = "Submit Responses";
  }
}

el.submitQuizBtn.addEventListener("click", () => {
  if (!currentState || !currentState.student) return;
  const total = currentState.questionCount;
  const answered = currentState.student.answers.filter((a) => Number.isInteger(a)).length;

  if (answered < total) {
    const remaining = total - answered;
    el.submitConfirmText.textContent = `You still have ${remaining} unanswered question${
      remaining === 1 ? "" : "s"
    }. Submit anyway?`;
    el.submitConfirmBanner.classList.remove("hidden");
    return;
  }
  submitQuizNow();
});

el.confirmSubmitYes.addEventListener("click", submitQuizNow);
el.confirmSubmitNo.addEventListener("click", () => {
  el.submitConfirmBanner.classList.add("hidden");
});

setInterval(updateTimers, 200);
fetchMyState();
