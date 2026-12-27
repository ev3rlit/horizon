/** A policy shared by manual training matches and the live play client. */
export function chooseShot(energy: number, readyAtUs: number, atUs: number) {
  return energy >= 3 && readyAtUs <= atUs
}
