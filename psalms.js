// First draft by AI; scholars divide some psalms differently.
export const GENRES = {
  탄식: ['#a9c3e6', '3-7 10 12-14 17 22 25 26 28 31 35 36 38 39 42-44 51 53-61 64 69-71 74 77 79 80 82 83 85 86 88 90 94 102 106 108 109 120 123 126 130 137 140-143'],
  찬양: ['#f5d06c', '8 19 24 29 33 46-48 65 66 68 76 81 84 87 93 95-100 103-105 111 113 114 117 122 134-136 145-150'],
  감사: ['#b9d98c', '9 30 32 34 40 41 67 75 92 107 116 118 124 138'],
  지혜: ['#9fd8cb', '1 15 37 49 50 73 78 112 119 127 128 133'],
  제왕: ['#e5a9c0', '2 18 20 21 45 72 89 101 110 132 144'],
  신뢰: ['#eeb08a', '11 16 23 27 52 62 63 91 115 121 125 129 131 139'],
};
export const BOOKS = [[1, 41], [42, 72], [73, 89], [90, 106], [107, 150]];
export const genreOf = [];
for (const name in GENRES) for (const part of GENRES[name][1].split(' ')) {
  const [a, b = a] = part.split('-').map(Number);
  for (let n = a; n <= b; n++) genreOf[n] = genreOf[n] ? '두 번!' : name;
}
