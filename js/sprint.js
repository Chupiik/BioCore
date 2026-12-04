// "Letter sprint": the name of an amino acid is shown, the learner presses its one-letter code.
// Pure game logic (no DOM, no storage), so it can be tested on its own.

const shuffle = (list, rng) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// letters: the one-letter codes to go through, asked in random order
export function createSprint({ letters, rng = Math.random }) {
  const queue = shuffle(letters, rng);
  const asked = new Set();
  const wrong = new Set();
  let correcting = false;        // after a mistake the right key has to be pressed before moving on
  let done = 0, mistakes = 0;

  return {
    total: letters.length,
    current: () => queue[0] ?? null,
    correcting: () => correcting,
    finished: () => queue.length === 0,
    done: () => done,
    mistakes: () => mistakes,
    missed: () => [...wrong],
    firstTryCorrect: () => letters.length - wrong.size,

    // result: "correct" | "wrong" | "still" (wrong again) | "corrected"; first: first answer for this code
    answer(key) {
      const target = queue[0];
      if (!target) return null;
      const hit = String(key).toUpperCase() === target;
      if (correcting) {
        if (!hit) return { result: "still", target, first: false };
        correcting = false;
        queue.shift();
        queue.splice(2 + Math.floor(rng() * 3), 0, target);      // comes back after 2-4 other questions
        return { result: "corrected", target, first: false };
      }
      const first = !asked.has(target);
      asked.add(target);
      if (hit) {
        queue.shift();
        done += 1;
        return { result: "correct", target, first };
      }
      correcting = true;
      mistakes += 1;
      wrong.add(target);
      return { result: "wrong", target, first };
    },
  };
}
