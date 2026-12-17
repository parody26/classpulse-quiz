/**
 * 10 sample MCQ questions with 3 options each.
 * `correctIndex` (0, 1, or 2) is kept strictly on the server until the quiz ends.
 */
const SAMPLE_QUESTIONS = [
  {
    id: 1,
    topic: "Computer Science",
    question: "Which data structure operates strictly on a Last-In, First-Out (LIFO) principle?",
    options: ["Queue", "Stack", "Linked List"],
    correctIndex: 1
  },
  {
    id: 2,
    topic: "Science",
    question: "Which planet in our solar system has the most prominent ring system?",
    options: ["Saturn", "Mars", "Venus"],
    correctIndex: 0
  },
  {
    id: 3,
    topic: "Mathematics",
    question: "What is the value of 15% of 200?",
    options: ["25", "30", "35"],
    correctIndex: 1
  },
  {
    id: 4,
    topic: "Web Basics",
    question: "Which HTTP status code indicates that a requested resource was not found?",
    options: ["200 OK", "404 Not Found", "500 Internal Server Error"],
    correctIndex: 1
  },
  {
    id: 5,
    topic: "Geography",
    question: "Which ocean is the largest and deepest on Earth?",
    options: ["Atlantic Ocean", "Indian Ocean", "Pacific Ocean"],
    correctIndex: 2
  },
  {
    id: 6,
    topic: "Physics",
    question: "What is the SI unit used to measure electrical resistance?",
    options: ["Ohm", "Watt", "Volt"],
    correctIndex: 0
  },
  {
    id: 7,
    topic: "Biology",
    question: "Which organelle is primarily responsible for producing cellular energy (ATP)?",
    options: ["Ribosome", "Golgi apparatus", "Mitochondrion"],
    correctIndex: 2
  },
  {
    id: 8,
    topic: "Logic & Computing",
    question: "How many bits make up a single byte?",
    options: ["4 bits", "8 bits", "16 bits"],
    correctIndex: 1
  },
  {
    id: 9,
    topic: "History",
    question: "In which year did humans first walk on the Moon during the Apollo 11 mission?",
    options: ["1965", "1969", "1973"],
    correctIndex: 1
  },
  {
    id: 10,
    topic: "Chemistry",
    question: "What is the chemical symbol for Gold on the periodic table?",
    options: ["Gd", "Ag", "Au"],
    correctIndex: 2
  }
];

module.exports = { SAMPLE_QUESTIONS };
