import { randomInt } from "node:crypto";

export function generatePassword() {
  const groups = ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz", "0123456789", "!@#$%&*?+-"];
  const pick = chars => chars[randomInt(chars.length)];
  const password = groups.map(pick);
  const alphabet = groups.join("");
  while (password.length < 16) password.push(pick(alphabet));
  for (let i = password.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [password[i], password[j]] = [password[j], password[i]];
  }
  return password.join("");
}

export function usernameBase(name, role) {
  const normalize = value => value.normalize("NFKD").toLowerCase().replace(/[^a-z]/g, "").slice(0, 20);
  return (normalize(name.split(/\s/)[0]) || "user") + "." + (normalize(role) || "staff");
}
