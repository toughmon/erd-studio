/** 받침 여부로 조사를 고른다. 한글이 아니면 "은(는)"처럼 둘 다 쓴다 */
export function particle(word: string, withFinal: string, withoutFinal: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return `${word}${withFinal}(${withoutFinal})`;
  return word + ((code - 0xac00) % 28 === 0 ? withoutFinal : withFinal);
}
