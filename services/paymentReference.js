export function paymentReference(value, method, { alphanumeric = false } = {}) {
  const reference = typeof value === 'string' ? value.trim() : '';
  const format = method === 'GCash' ? /^[0-9]+$/ : alphanumeric ? /^[A-Za-z0-9]+$/ : /^[^\u0000-\u001f\u007f]+$/;
  if (!format.test(reference) || reference.length > 100) {
    const hint = method === 'GCash' ? 'Enter the digits from your GCash receipt.' : 'Enter the reference from your QR Ph receipt.';
    throw Object.assign(new Error(`${hint} Use up to 100 characters.`), { status: 422 });
  }
  return reference;
}
