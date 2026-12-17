import {
  apiFetch,
  createLiveSocket,
  escapeHtml,
  formatCountdown,
  formatDurationPrecise,
  getStudentPortalUrl,
  statusLabel
} from "./common.js";

const STORAGE_KEY_TEACHER_TOKEN = "classpulse_teacher_token";
const LETTERS = ["A", "B", "C"];

let teacherToken = sessionStorage.getItem(STORAGE_KEY_TEACHER_TOKEN) || null;
let currentState = null;
let clockOffsetMs = 0;
let previewVisible = true;
let renderedQuestionsSignature = "";
let draftQuestions = [];
let hasUnsavedQuestions = false;

const el = {
  statusPill: document.getElementById("status-pill"),
  statusText: document.getElementById("status-text"),
  logoutBtn: document.getElementById("teacher-logout-btn"),

  viewLogin: document.getElementById("view-login"),
  viewWaiting: document.getElementById("view-waiting"),
  viewRunning: document.getElementById("view-running"),
  viewEnded: document.getElementById("view-ended"),

  loginForm: document.getElementById("login-form"),
  passcodeInput: document.getElementById("teacher-passcode"),
  togglePassBtn: document.getElementById("toggle-pass-btn"),
  loginError: document.getElementById("login-error"),
  loginBtn: document.getElementById("login-btn"),

  studentLinkInput: document.getElementById("student-link-input"),
  studentViewLink: document.getElementById("student-view-link"),
  copyLinkBtn: document.getElementById("copy-link-btn"),
  durationPresets: document.getElementById("duration-presets"),
  customDurationInput: document.getElementById("custom-duration-input"),
  startError: document.getElementById("start-error"),
  startQuizBtn: document.getElementById("start-quiz-btn"),
  lobbyStudentCount: document.getElementById("lobby-student-count"),
  lobbyRoster: document.getElementById("lobby-roster"),
  lobbyEmpty: document.getElementById("lobby-empty"),
  togglePreviewBtn: document.getElementById("toggle-preview-btn"),
  editorQCount: document.getElementById("editor-q-count"),
  addQuestionBtn: document.getElementById("add-question-btn"),
  restoreQuestionsBtn: document.getElementById("restore-questions-btn"),
  saveQuestionsBtn: document.getElementById("save-questions-btn"),
  questionsEditorError: document.getElementById("questions-editor-error"),
  questionsEditorSuccess: document.getElementById("questions-editor-success"),
  teacherQuestionPreview: document.getElementById("teacher-question-preview"),

  teacherLiveTimer: document.getElementById("teacher-live-timer"),
  teacherTimeBar: document.getElementById("teacher-time-bar"),
  endQuizBtn: document.getElementById("end-quiz-btn"),
  liveJoined: document.getElementById("live-joined"),
  liveSubmitted: document.getElementById("live-submitted"),
  liveInProgress: document.getElementById("live-in-progress"),
  liveStudentsTbody: document.getElementById("live-students-tbody"),

  endTotal: document.getElementById("end-total"),
  endSubmitted: document.getElementById("end-submitted"),
  endAvgAcc: document.getElementById("end-avg-acc"),
  endAvgTime: document.getElementById("end-avg-time"),
  podiumGrid: document.getElementById("podium-grid"),
  leaderboardEmpty: document.getElementById("leaderboard-empty"),
  leaderboardTableWrap: document.getElementById("leaderboard-table-wrap"),
  top10Tbody: document.getElementById("top10-tbody"),
  exportCsvBtn: document.getElementById("export-csv-btn"),
  resetQuizBtn: document.getElementById("reset-quiz-btn")
};

const configuredStudentUrl = window.QUIZ_CONFIG?.studentPortalUrl || "";
const isTeacherOnlyHost = Boolean(window.QUIZ_CONFIG?.teacherOnlyPortal);
if (configuredStudentUrl) {
  const normalizedUrl = getStudentPortalUrl();
  el.studentLinkInput.value = normalizedUrl;
  el.studentViewLink.href = normalizedUrl;
} else if (isTeacherOnlyHost) {
  el.studentLinkInput.value = "Share your Vercel Student Portal URL";
  el.studentViewLink.classList.add("hidden");
} else {
  el.studentLinkInput.value = getStudentPortalUrl();
}

function saveTeacherToken(token) {
  teacherToken = token;
  sessionStorage.setItem(STORAGE_KEY_TEACHER_TOKEN, token);
}

function clearTeacherToken() {
  teacherToken = null;
  sessionStorage.removeItem(STORAGE_KEY_TEACHER_TOKEN);
}

function showOnlyView(viewEl) {
  for (const v of [el.viewLogin, el.viewWaiting, el.viewRunning, el.viewEnded]) {
    v.classList.toggle("hidden", v !== viewEl);
  }
}

function getSyncedRemainingMs() {
  if (!currentState || currentState.status !== "running" || !currentState.endsAt) {
    return 0;
  }
  const estimatedServerNow = Date.now() + clockOffsetMs;
  return Math.max(0, currentState.endsAt - estimatedServerNow);
}

function updateLiveTimerUI() {
  if (!currentState || currentState.status !== "running") return;
  const remainingMs = getSyncedRemainingMs();
  const totalMs = Math.max(1, currentState.durationSeconds * 1000);
  const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));

  el.teacherLiveTimer.textContent = formatCountdown(remainingMs);
  el.teacherLiveTimer.classList.remove("warn", "critical");
  if (remainingMs <= 10_000) {
    el.teacherLiveTimer.classList.add("critical");
  } else if (remainingMs <= 30_000) {
    el.teacherLiveTimer.classList.add("warn");
  }
  el.teacherTimeBar.style.width = `${pct}%`;
}

function cloneDraftQuestions(list) {
  return (list || []).map((q) => ({
    topic: q.topic || "General",
    question: q.question || "",
    options: Array.isArray(q.options) ? [...q.options] : ["", "", ""],
    correctIndex: Number.isInteger(q.correctIndex) ? q.correctIndex : 0
  }));
}

function setUnsavedQuestions(dirty) {
  hasUnsavedQuestions = dirty;
  el.saveQuestionsBtn.textContent = dirty ? "Save Questions*" : "Save Questions";
}

function renderQuestionEditor() {
  el.editorQCount.textContent = String(draftQuestions.length);
  const disableRemove = draftQuestions.length <= 1;

  el.teacherQuestionPreview.innerHTML = draftQuestions
    .map(
      (q, qIdx) => `
      <article class="editor-card" data-q-index="${qIdx}">
        <div class="editor-header">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap">
            <span class="q-number">Question ${qIdx + 1}</span>
            <input
              type="text"
              class="input editor-topic-input"
              data-field="topic"
              data-q="${qIdx}"
              value="${escapeHtml(q.topic)}"
              placeholder="Topic (e.g., Science)"
              maxlength="40"
            />
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            data-remove-q="${qIdx}"
            ${disableRemove ? "disabled" : ""}
          >
            Remove
          </button>
        </div>

        <textarea
          class="editor-textarea"
          data-field="question"
          data-q="${qIdx}"
          placeholder="Enter question text..."
        >${escapeHtml(q.question)}</textarea>

        <div class="options-list">
          ${[0, 1, 2]
            .map((optIdx) => {
              const isCorrect = q.correctIndex === optIdx;
              return `
                <div class="editor-option-row ${isCorrect ? "is-correct" : ""}" data-row-q="${qIdx}" data-row-opt="${optIdx}">
                  <span class="option-letter">${LETTERS[optIdx]}</span>
                  <input
                    type="text"
                    class="editor-option-input"
                    data-field="option"
                    data-q="${qIdx}"
                    data-opt="${optIdx}"
                    value="${escapeHtml(q.options[optIdx] || "")}"
                    placeholder="Option ${LETTERS[optIdx]}"
                  />
                  <button
                    type="button"
                    class="answer-key-toggle"
                    data-set-correct-q="${qIdx}"
                    data-set-correct-opt="${optIdx}"
                  >
                    ${isCorrect ? "✓ Correct Key" : "Mark Correct"}
                  </button>
                </div>
              `;
            })
            .join("")}
        </div>
      </article>
    `
    )
    .join("");
}

function syncQuestionEditorFromState(state) {
  if (!Array.isArray(state.questions)) return;
  const sig = `${state.sessionId}:${JSON.stringify(state.questions)}`;
  if (hasUnsavedQuestions || renderedQuestionsSignature === sig) return;

  renderedQuestionsSignature = sig;
  draftQuestions = cloneDraftQuestions(state.questions);
  renderQuestionEditor();
}

function renderWaiting(state) {
  const list = state.participants || [];
  el.lobbyStudentCount.textContent = String(list.length);
  el.lobbyEmpty.classList.toggle("hidden", list.length > 0);

  el.lobbyRoster.innerHTML = list
    .map((s) => {
      const initial = escapeHtml((s.name || "?").charAt(0).toUpperCase());
      return `
        <span class="student-chip">
          <span class="student-avatar">${initial}</span>
          <span>${escapeHtml(s.name)}</span>
        </span>
      `;
    })
    .join("");

  syncQuestionEditorFromState(state);
}

function renderRunning(state) {
  const list = state.participants || [];
  const submitted = list.filter((p) => p.submitted).length;
  const inProgress = Math.max(0, list.length - submitted);

  el.liveJoined.textContent = String(list.length);
  el.liveSubmitted.textContent = String(submitted);
  el.liveInProgress.textContent = String(inProgress);

  if (list.length === 0) {
    el.liveStudentsTbody.innerHTML = `
      <tr>
        <td colspan="4" class="muted">No students have joined yet.</td>
      </tr>
    `;
  } else {
    el.liveStudentsTbody.innerHTML = list
      .map((s) => {
        const pct = Math.round((s.answeredCount / state.questionCount) * 100);
        const statusTag = s.submitted
          ? `<span class="tag tag-green">Submitted</span>`
          : `<span class="tag tag-indigo">Solving</span>`;
        const timeText = s.submitted ? formatDurationPrecise(s.timeTakenMs) : "—";
        return `
          <tr>
            <td><strong>${escapeHtml(s.name)}</strong></td>
            <td>
              <div class="accuracy-bar">
                <div class="accuracy-track">
                  <div class="accuracy-fill" style="width:${pct}%; background: var(--primary)"></div>
                </div>
                <span class="mono small">${s.answeredCount}/${state.questionCount}</span>
              </div>
            </td>
            <td>${statusTag}</td>
            <td class="mono">${timeText}</td>
          </tr>
        `;
      })
      .join("");
  }

  updateLiveTimerUI();
}

function renderEnded(state) {
  const stats = state.stats || {
    totalParticipants: 0,
    submittedCount: 0,
    averageAccuracyPercent: 0,
    averageTimeMs: 0
  };
  const topScorers = state.topScorers || [];

  el.endTotal.textContent = String(stats.totalParticipants);
  el.endSubmitted.textContent = String(stats.submittedCount);
  el.endAvgAcc.textContent = `${stats.averageAccuracyPercent}%`;
  el.endAvgTime.textContent = formatDurationPrecise(stats.averageTimeMs);

  // Podium (top 3)
  if (topScorers.length > 0) {
    const podiumEntries = topScorers.slice(0, 3);
    el.podiumGrid.classList.remove("hidden");
    el.podiumGrid.innerHTML = podiumEntries
      .map((entry, idx) => {
        const medalClass = `rank-${Math.min(3, entry.rank)}`;
        const icon = idx === 0 ? "🏆" : idx === 1 ? "🥈" : "🥉";
        return `
          <div class="podium-card ${medalClass}">
            <div class="medal-badge">${icon}</div>
            <div class="small muted">Rank #${entry.rank}</div>
            <div style="font-size: 18px; font-weight: 800; margin: 4px 0 8px">
              ${escapeHtml(entry.name)}
            </div>
            <div class="mono" style="font-weight: 700; color: var(--emerald); font-size: 16px">
              ${entry.correctCount}/${entry.totalQuestions} (${entry.accuracyPercent}%)
            </div>
            <div class="small muted mono" style="margin-top: 4px">
              Time: ${formatDurationPrecise(entry.timeTakenMs)}
            </div>
          </div>
        `;
      })
      .join("");
  } else {
    el.podiumGrid.classList.add("hidden");
  }

  const hasRows = topScorers.length > 0;
  el.leaderboardEmpty.classList.toggle("hidden", hasRows);
  el.leaderboardTableWrap.classList.toggle("hidden", !hasRows);
  el.exportCsvBtn.disabled = !hasRows;

  el.top10Tbody.innerHTML = topScorers
    .map((entry) => {
      const rankClass =
        entry.rank === 1
          ? "top-1"
          : entry.rank === 2
          ? "top-2"
          : entry.rank === 3
          ? "top-3"
          : "";
      const subTag = entry.submitted
        ? `<span class="tag tag-green">Submitted</span>`
        : `<span class="tag tag-amber">Auto-saved</span>`;

      return `
        <tr>
          <td><span class="rank-badge ${rankClass} mono">#${entry.rank}</span></td>
          <td><strong>${escapeHtml(entry.name)}</strong></td>
          <td>
            <div class="accuracy-bar">
              <div class="accuracy-track">
                <div class="accuracy-fill" style="width:${entry.accuracyPercent}%"></div>
              </div>
              <span class="mono" style="font-weight: 700">${entry.accuracyPercent}%</span>
            </div>
          </td>
          <td class="mono">${entry.correctCount} / ${entry.totalQuestions}</td>
          <td class="mono">${formatDurationPrecise(entry.timeTakenMs)}</td>
          <td>${subTag}</td>
        </tr>
      `;
    })
    .join("");
}

function applyState(state) {
  if (Number.isFinite(state.serverTime)) {
    clockOffsetMs = state.serverTime - Date.now();
  }

  el.statusPill.className = `status-pill ${state.status}`;
  el.statusText.textContent = statusLabel(state.status);

  // Only render teacher dashboard if payload is authenticated teacher state
  if (state.role !== "teacher") {
    el.logoutBtn.classList.add("hidden");
    showOnlyView(el.viewLogin);
    return;
  }

  currentState = state;
  el.logoutBtn.classList.remove("hidden");

  if (state.status === "waiting") {
    renderWaiting(state);
    showOnlyView(el.viewWaiting);
  } else if (state.status === "running") {
    renderRunning(state);
    showOnlyView(el.viewRunning);
  } else if (state.status === "ended") {
    renderEnded(state);
    showOnlyView(el.viewEnded);
  }
}

async function fetchTeacherState() {
  if (!teacherToken) {
    const res = await apiFetch("/api/quiz/status");
    if (res.ok) applyState(await res.json());
    return;
  }
  const res = await apiFetch("/api/teacher/state", {
    headers: { "x-teacher-token": teacherToken }
  });
  if (res.ok) {
    applyState(await res.json());
  } else {
    clearTeacherToken();
    const pubRes = await apiFetch("/api/quiz/status");
    if (pubRes.ok) applyState(await pubRes.json());
  }
}

const socket = createLiveSocket({
  role: "teacher",
  getToken: () => teacherToken,
  onState: (state) => {
    // Ignore unauthenticated public broadcasts while logged in as teacher
    if (teacherToken && state.role !== "teacher") return;
    applyState(state);
  },
  onFallbackPoll: fetchTeacherState
});

// Login & Passcode visibility
el.togglePassBtn.addEventListener("click", () => {
  const isPass = el.passcodeInput.type === "password";
  el.passcodeInput.type = isPass ? "text" : "password";
  el.togglePassBtn.textContent = isPass ? "Hide" : "Show";
});

el.loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.loginError.classList.add("hidden");
  el.loginBtn.disabled = true;
  el.loginBtn.textContent = "Verifying...";

  try {
    const res = await apiFetch("/api/teacher/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: el.passcodeInput.value })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Invalid passcode.");
    }
    saveTeacherToken(data.teacherToken);
    el.passcodeInput.value = "";
    applyState(data.state);
    socket.authenticate();
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.classList.remove("hidden");
  } finally {
    el.loginBtn.disabled = false;
    el.loginBtn.textContent = "Unlock Teacher Portal";
  }
});

el.logoutBtn.addEventListener("click", () => {
  clearTeacherToken();
  currentState = null;
  el.logoutBtn.classList.add("hidden");
  showOnlyView(el.viewLogin);
});

// Duration presets & copy link
el.durationPresets.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-sec]");
  if (!btn) return;
  const sec = Number(btn.dataset.sec);
  el.customDurationInput.value = String(sec);
  el.durationPresets.querySelectorAll(".preset-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
});

el.customDurationInput.addEventListener("input", () => {
  const sec = Number(el.customDurationInput.value);
  el.durationPresets.querySelectorAll(".preset-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.sec) === sec);
  });
});

el.copyLinkBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(el.studentLinkInput.value);
    el.copyLinkBtn.textContent = "Copied!";
    setTimeout(() => {
      el.copyLinkBtn.textContent = "Copy";
    }, 1500);
  } catch {
    el.studentLinkInput.select();
  }
});

el.togglePreviewBtn.addEventListener("click", () => {
  previewVisible = !previewVisible;
  el.teacherQuestionPreview.classList.toggle("hidden", !previewVisible);
  el.togglePreviewBtn.textContent = previewVisible ? "Hide Editor" : "Show Editor";
});

// Question & Answer Key Editor Handlers
function clearEditorBanners() {
  el.questionsEditorError.classList.add("hidden");
  el.questionsEditorSuccess.classList.add("hidden");
}

el.teacherQuestionPreview.addEventListener("input", (e) => {
  const target = e.target;
  const field = target.dataset.field;
  const qIdx = Number(target.dataset.q);
  if (!field || !Number.isInteger(qIdx) || !draftQuestions[qIdx]) return;

  clearEditorBanners();
  if (field === "topic") {
    draftQuestions[qIdx].topic = target.value;
  } else if (field === "question") {
    draftQuestions[qIdx].question = target.value;
  } else if (field === "option") {
    const optIdx = Number(target.dataset.opt);
    draftQuestions[qIdx].options[optIdx] = target.value;
  }
  setUnsavedQuestions(true);
});

el.teacherQuestionPreview.addEventListener("click", (e) => {
  const correctBtn = e.target.closest("[data-set-correct-q]");
  if (correctBtn) {
    const qIdx = Number(correctBtn.dataset.setCorrectQ);
    const optIdx = Number(correctBtn.dataset.setCorrectOpt);
    if (!draftQuestions[qIdx]) return;

    clearEditorBanners();
    draftQuestions[qIdx].correctIndex = optIdx;
    setUnsavedQuestions(true);

    const card = el.teacherQuestionPreview.querySelector(`[data-q-index="${qIdx}"]`);
    if (card) {
      card.querySelectorAll(".editor-option-row").forEach((row) => {
        const isMatch = Number(row.dataset.rowOpt) === optIdx;
        row.classList.toggle("is-correct", isMatch);
        const btn = row.querySelector(".answer-key-toggle");
        if (btn) btn.textContent = isMatch ? "✓ Correct Key" : "Mark Correct";
      });
    }
    return;
  }

  const removeBtn = e.target.closest("[data-remove-q]");
  if (removeBtn && draftQuestions.length > 1) {
    const qIdx = Number(removeBtn.dataset.removeQ);
    clearEditorBanners();
    draftQuestions.splice(qIdx, 1);
    setUnsavedQuestions(true);
    renderQuestionEditor();
  }
});

el.addQuestionBtn.addEventListener("click", () => {
  clearEditorBanners();
  if (draftQuestions.length >= 50) {
    el.questionsEditorError.textContent = "Maximum 50 questions allowed.";
    el.questionsEditorError.classList.remove("hidden");
    return;
  }
  draftQuestions.push({
    topic: "General",
    question: "",
    options: ["", "", ""],
    correctIndex: 0
  });
  setUnsavedQuestions(true);
  if (!previewVisible) {
    previewVisible = true;
    el.teacherQuestionPreview.classList.remove("hidden");
    el.togglePreviewBtn.textContent = "Hide Editor";
  }
  renderQuestionEditor();
  const lastCard = el.teacherQuestionPreview.lastElementChild;
  if (lastCard) {
    lastCard.scrollIntoView({ behavior: "smooth", block: "center" });
    lastCard.querySelector("textarea")?.focus();
  }
});

async function saveQuestionsToServer() {
  if (!teacherToken) return false;
  clearEditorBanners();
  el.saveQuestionsBtn.disabled = true;
  el.saveQuestionsBtn.textContent = "Saving...";

  try {
    const res = await apiFetch("/api/teacher/questions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ questions: draftQuestions })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Could not save questions.");
    }
    setUnsavedQuestions(false);
    renderedQuestionsSignature = "";
    applyState(data);
    el.questionsEditorSuccess.textContent = `Saved ${data.questions.length} question${
      data.questions.length === 1 ? "" : "s"
    } & answer key!`;
    el.questionsEditorSuccess.classList.remove("hidden");
    return true;
  } catch (err) {
    el.questionsEditorError.textContent = err.message;
    el.questionsEditorError.classList.remove("hidden");
    return false;
  } finally {
    el.saveQuestionsBtn.disabled = false;
    setUnsavedQuestions(hasUnsavedQuestions);
  }
}

el.saveQuestionsBtn.addEventListener("click", saveQuestionsToServer);

el.restoreQuestionsBtn.addEventListener("click", async () => {
  if (!teacherToken) return;
  clearEditorBanners();
  el.restoreQuestionsBtn.disabled = true;
  try {
    const res = await apiFetch("/api/teacher/questions/reset", {
      method: "POST",
      headers: { "x-teacher-token": teacherToken }
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Could not restore sample questions.");
    }
    setUnsavedQuestions(false);
    renderedQuestionsSignature = "";
    applyState(data);
    el.questionsEditorSuccess.textContent = "Restored the 10 default sample questions & answer key.";
    el.questionsEditorSuccess.classList.remove("hidden");
  } catch (err) {
    el.questionsEditorError.textContent = err.message;
    el.questionsEditorError.classList.remove("hidden");
  } finally {
    el.restoreQuestionsBtn.disabled = false;
  }
});

// Teacher Controls: Start, End, Reset, Export CSV
el.startQuizBtn.addEventListener("click", async () => {
  if (!teacherToken) return;
  el.startError.classList.add("hidden");

  if (hasUnsavedQuestions) {
    const savedOk = await saveQuestionsToServer();
    if (!savedOk) {
      el.startError.textContent = "Please fix the question editor errors before starting.";
      el.startError.classList.remove("hidden");
      return;
    }
  }

  const durationSeconds = Number(el.customDurationInput.value);

  el.startQuizBtn.disabled = true;
  el.startQuizBtn.textContent = "Starting Quiz...";
  try {
    const res = await apiFetch("/api/teacher/start", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({ durationSeconds })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Could not start quiz.");
    }
    applyState(data);
  } catch (err) {
    el.startError.textContent = err.message;
    el.startError.classList.remove("hidden");
  } finally {
    el.startQuizBtn.disabled = false;
    el.startQuizBtn.textContent = "Start Quiz Now";
  }
});

el.endQuizBtn.addEventListener("click", async () => {
  if (!teacherToken) return;
  el.endQuizBtn.disabled = true;
  try {
    const res = await apiFetch("/api/teacher/end", {
      method: "POST",
      headers: { "x-teacher-token": teacherToken }
    });
    if (res.ok) {
      applyState(await res.json());
    }
  } finally {
    el.endQuizBtn.disabled = false;
  }
});

el.resetQuizBtn.addEventListener("click", async () => {
  if (!teacherToken) return;
  el.resetQuizBtn.disabled = true;
  try {
    const res = await apiFetch("/api/teacher/reset", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-teacher-token": teacherToken
      },
      body: JSON.stringify({
        durationSeconds: Number(el.customDurationInput.value) || 180
      })
    });
    if (res.ok) {
      applyState(await res.json());
    }
  } finally {
    el.resetQuizBtn.disabled = false;
  }
});

el.exportCsvBtn.addEventListener("click", () => {
  const rows = currentState?.topScorers || [];
  if (rows.length === 0) return;

  const header = ["Rank", "Student Name", "Correct", "Total", "Accuracy %", "Time Taken (s)", "Status"];
  const lines = [
    header.join(","),
    ...rows.map((r) =>
      [
        r.rank,
        `"${String(r.name).replaceAll('"', '""')}"`,
        r.correctCount,
        r.totalQuestions,
        r.accuracyPercent,
        (r.timeTakenMs / 1000).toFixed(1),
        r.submitted ? "Submitted" : "Auto-saved"
      ].join(",")
    )
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "quiz-top-10-scorers.csv";
  a.click();
  URL.revokeObjectURL(url);
});

setInterval(updateLiveTimerUI, 200);
fetchTeacherState();
