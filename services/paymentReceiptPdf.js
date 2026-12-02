import PDFDocument from 'pdfkit';

const money = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const receiptMoney = amount => 'PHP ' + money.format(Number(amount));

export function paymentReceiptPdf({ title, reference, fields, entries, total, balance }) {
  const pdf = new PDFDocument({ size: 'A4', margin: 48, info: { Title: title, Author: 'DormMap' } });
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    pdf.on('data', chunk => chunks.push(chunk));
    pdf.once('end', () => resolve(Buffer.concat(chunks)));
    pdf.once('error', reject);
  });

  pdf.font('Helvetica-Bold').fontSize(13).fillColor('#047857').text('DormMap');
  pdf.moveDown(.35).fontSize(24).fillColor('#0F172A').text(title);
  pdf.moveDown(.45).font('Helvetica').fontSize(10).fillColor('#475569').text(reference);
  pdf.moveDown(1);

  for (const [label, value] of fields) {
    if (!value) continue;
    pdf.font('Helvetica-Bold').fontSize(10).fillColor('#475569').text(label);
    pdf.font('Helvetica').fontSize(12).fillColor('#0F172A').text(String(value)).moveDown(.65);
  }

  pdf.moveDown(.4).font('Helvetica-Bold').fontSize(13).fillColor('#047857').text('Confirmed payments');
  for (const { description, amount, reference: paymentReference } of entries) {
    pdf.moveDown(.55).font('Helvetica-Bold').fontSize(11).fillColor('#0F172A')
      .text(description + '  |  ' + receiptMoney(amount));
    if (paymentReference) {
      pdf.font('Helvetica').fontSize(10).fillColor('#475569').text('Reference ' + paymentReference);
    }
  }

  pdf.moveDown(1.25).font('Helvetica-Bold').fontSize(14).fillColor('#047857').text('Total confirmed  ' + receiptMoney(total));
  if (balance != null) pdf.moveDown(.4).fontSize(11).fillColor('#0F172A').text('Remaining balance  ' + receiptMoney(balance));
  pdf.end();
  return result;
}
