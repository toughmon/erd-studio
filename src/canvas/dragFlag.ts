// 이번에 마우스를 누른 동안 카드나 관계선을 실제로 끌어 옮겼는지.
// 끌어 옮기다 골라진 것 때문에 속성 패널이 펼쳐지지 않게 하려고 쓴다 (클릭으로 고를 때만 펼친다).
// 다음에 누를 때까지 값을 둔다: 끌기를 마친 뒤 브라우저가 클릭을 보내도 무시할 수 있게

let dragged = false;

/** 마우스를 새로 누를 때 지운다 */
export function resetDragged(): void {
  dragged = false;
}

/** 캔버스가 카드나 관계선을 끄는 중이라고 알린다 */
export function markDragged(): void {
  dragged = true;
}

/** 이번에 누른 동안 카드나 관계선을 끌었는지 */
export function wasDragged(): boolean {
  return dragged;
}
