/**
 * Pure scoring, ranking, and state projection helpers.
 */

function scoreStudentAnswers(answers, questions) {
  let correctCount = 0;
  let answeredCount = 0;
  const breakdown = questions.map((q, index) => {
    const selectedIndex = Array.isArray(answers) ? answers[index] : null;
    const isValidSelection = Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < q.options.length;
    if (isValidSelection) {
      answeredCount += 1;
    }
    const isCorrect = isValidSelection && selectedIndex === q.correctIndex;
    if (isCorrect) {
      correctCount += 1;
    }
    return {
      questionId: q.id,
      selectedIndex: isValidSelection ? selectedIndex : null,
      correctIndex: q.correctIndex,
      isCorrect
    };
  });

  const totalQuestions = questions.length;
  const accuracyPercent = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;

  return {
    correctCount,
    answeredCount,
    totalQuestions,
    accuracyPercent,
    breakdown
  };
}

/**
 * Compares two scored student records:
 * 1. First priority: higher accuracy (correctCount)
 * 2. Second priority: lower time taken (timeTakenMs)
 * 3. Deterministic tie-breaker: earlier join order / name
 */
function compareParticipants(a, b) {
  if (b.correctCount !== a.correctCount) {
    return b.correctCount - a.correctCount;
  }
  if (a.timeTakenMs !== b.timeTakenMs) {
    return a.timeTakenMs - b.timeTakenMs;
  }
  if (a.joinedAt !== b.joinedAt) {
    return a.joinedAt - b.joinedAt;
  }
  return a.name.localeCompare(b.name);
}

/**
 * Computes full sorted leaderboard and assigns ranks.
 * Standard competition ranking (1, 2, 2, 4) when both accuracy and timeTakenMs match,
 * otherwise strict 1..N ordering.
 */
function computeLeaderboard(participants, questions, durationMs) {
  const scored = participants.map((student) => {
    const result = scoreStudentAnswers(student.answers, questions);
    const timeTakenMs = Number.isFinite(student.timeTakenMs)
      ? Math.max(0, Math.min(durationMs, student.timeTakenMs))
      : durationMs;

    return {
      id: student.id,
      name: student.name,
      joinedAt: student.joinedAt,
      submitted: Boolean(student.submitted),
      submittedAt: student.submittedAt || null,
      timeTakenMs,
      correctCount: result.correctCount,
      answeredCount: result.answeredCount,
      totalQuestions: result.totalQuestions,
      accuracyPercent: result.accuracyPercent,
      breakdown: result.breakdown
    };
  });

  scored.sort(compareParticipants);

  let currentRank = 1;
  return scored.map((entry, idx) => {
    if (idx > 0) {
      const prev = scored[idx - 1];
      const sameScoreAndTime =
        prev.correctCount === entry.correctCount && prev.timeTakenMs === entry.timeTakenMs;
      if (!sameScoreAndTime) {
        currentRank = idx + 1;
      }
    }
    return {
      ...entry,
      rank: currentRank
    };
  });
}

function getTopScorers(leaderboard, limit = 10) {
  return leaderboard.slice(0, limit).map(({ breakdown, ...summary }) => summary);
}

function sanitizeQuestionsForStudent(questions, revealAnswers = false) {
  return questions.map((q) => ({
    id: q.id,
    topic: q.topic,
    question: q.question,
    options: q.options,
    ...(revealAnswers ? { correctIndex: q.correctIndex } : {})
  }));
}

function cloneQuestions(questions) {
  return questions.map((q) => ({
    id: q.id,
    topic: q.topic,
    question: q.question,
    options: [...q.options],
    correctIndex: q.correctIndex
  }));
}

function validateAndNormalizeQuestions(rawQuestions) {
  if (!Array.isArray(rawQuestions) || rawQuestions.length < 1 || rawQuestions.length > 50) {
    return { error: "Please provide between 1 and 50 questions." };
  }

  const normalized = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const item = rawQuestions[i];
    if (!item || typeof item !== "object") {
      return { error: `Question ${i + 1} is invalid.` };
    }

    const questionText = typeof item.question === "string" ? item.question.trim() : "";
    if (!questionText) {
      return { error: `Question ${i + 1} text cannot be empty.` };
    }

    const topicText =
      typeof item.topic === "string" && item.topic.trim()
        ? item.topic.trim().slice(0, 40)
        : "General";

    if (!Array.isArray(item.options) || item.options.length !== 3) {
      return { error: `Question ${i + 1} must have exactly 3 options.` };
    }

    const options = [];
    for (let j = 0; j < 3; j++) {
      const optText = typeof item.options[j] === "string" ? item.options[j].trim() : "";
      if (!optText) {
        return {
          error: `Question ${i + 1}, Option ${["A", "B", "C"][j]} cannot be empty.`
        };
      }
      options.push(optText);
    }

    const correctIndex = Number(item.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 2) {
      return { error: `Question ${i + 1} must select a valid correct answer (A, B, or C).` };
    }

    normalized.push({
      id: i + 1,
      topic: topicText,
      question: questionText,
      options,
      correctIndex
    });
  }

  return { questions: normalized };
}

module.exports = {
  scoreStudentAnswers,
  compareParticipants,
  computeLeaderboard,
  getTopScorers,
  sanitizeQuestionsForStudent,
  cloneQuestions,
  validateAndNormalizeQuestions
};
