/** Keyboard and autofill hints for one payout field. */
export interface FieldInput {
  inputMode: "text" | "tel" | "numeric" | "email";
  autoComplete?: string;
  autoCapitalize?: "off" | "words";
  autoCorrect?: "off";
}
