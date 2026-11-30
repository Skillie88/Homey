/**
 * What is wrong with a typed e-mail address, as the key of the sentence the login says: nothing typed
 * ("Enter your e-mail address.") is told apart from something that is not an address ("abc": "That is
 * not an e-mail address."). Null when it looks like an address.
 */
export function emailProblem(typed: string): 'email_required' | 'email_invalid' | null {
  const address = typed.trim();
  if (!address) return 'email_required';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? null : 'email_invalid';
}
