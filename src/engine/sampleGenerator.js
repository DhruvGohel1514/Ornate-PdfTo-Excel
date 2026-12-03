import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export const SAMPLE_TEMPLATES = [
  {
    id: 'bank-statement',
    title: 'Bank Account Statement',
    subtitle: 'Bordered statement with Dr/Cr & running balance',
    fileName: 'Ornate_Sample_Bank_Statement.pdf',
  },
  {
    id: 'gst-invoice',
    title: 'GST Tax Invoice',
    subtitle: 'Party header, HSN items table & GST totals',
    fileName: 'Ornate_Sample_GST_Invoice.pdf',
  },
  {
    id: 'sales-ledger',
    title: 'Multi-Page Sales Register',
    subtitle: '2-page borderless ERP report with totals',
    fileName: 'Ornate_Sample_Sales_Register.pdf',
  },
];

/**
 * Generate an in-memory PDF ArrayBuffer for instant user testing across different document types.
 */
export function generateSamplePdf(templateId) {
  const doc = new jsPDF({ orientation: templateId === 'sales-ledger' ? 'landscape' : 'portrait' });

  if (templateId === 'bank-statement') {
    doc.setFontSize(15);
    doc.text('ORNATE COMMERCIAL BANK — ACCOUNT STATEMENT', 14, 18);
    doc.setFontSize(9.5);
    doc.text('Account Holder: Aarav Jewels & Exports Pvt. Ltd.', 14, 26);
    doc.text('Account No: 00419823001124   |   Statement Period: 01-Nov-2026 to 26-Nov-2026', 14, 32);

    autoTable(doc, {
      startY: 38,
      theme: 'grid',
      headStyles: { fillColor: [15, 23, 42] },
      head: [['Txn Date', 'Ref / Chq No', 'Particulars', 'Debit (INR)', 'Credit (INR)', 'Balance (INR)']],
      body: [
        ['01-11-2026', 'OB-001', 'Opening Balance B/F', '', '', '425,000.00'],
        ['03-11-2026', 'NEFT8821', 'NEFT Inward - Shree Gold Bullion', '', '185,500.00', '610,500.00'],
        ['06-11-2026', 'RTGS4410', 'Vendor Payment - Meera Diamonds', '92,400.00', '', '518,100.00'],
        ['10-11-2026', 'UPI99231', 'Office Internet & Cloud Hosting', '4,850.00', '', '513,250.00'],
        ['14-11-2026', 'CHQ77412', 'Showroom Rent November 2026', '55,000.00', '', '458,250.00'],
        ['19-11-2026', 'IMPS3019', 'Retail Settlement Batch #409', '', '240,800.00', '699,050.00'],
        ['24-11-2026', 'NEFT9102', 'GST Tax Challan Payment', '38,250.00', '', '660,800.00'],
      ],
    });
  } else if (templateId === 'gst-invoice') {
    doc.setFontSize(16);
    doc.text('TAX INVOICE — ORNATE ENTERPRISES', 14, 18);
    doc.setFontSize(9.5);
    doc.text('Invoice No: ORN/26-27/1048', 14, 26);
    doc.text('Invoice Date: 26-11-2026', 14, 31);
    doc.text('Buyer: Kavya Traders, Surat (GSTIN: 24AABCK1234F1Z5)', 14, 36);

    autoTable(doc, {
      startY: 43,
      theme: 'grid',
      headStyles: { fillColor: [5, 150, 105] },
      head: [['Sr.', 'Item Description', 'HSN', 'Qty', 'Rate', 'Taxable Amt', 'GST (3%)', 'Line Total']],
      body: [
        ['1', '22K Gold Necklace Set 916', '7113', '2', '68,500.00', '137,000.00', '4,110.00', '141,110.00'],
        ['2', '18K Studded Diamond Ring', '7113', '4', '24,200.00', '96,800.00', '2,904.00', '99,704.00'],
        ['3', 'Pure Silver Pooja Thali 999', '7114', '3', '14,500.00', '43,500.00', '1,305.00', '44,805.00'],
        ['4', '22K Bangles Pair (Hallmarked)', '7113', '1', '112,000.00', '112,000.00', '3,360.00', '115,360.00'],
      ],
    });
  } else {
    // 2-page borderless ERP register
    const head = [['Vou No', 'Date', 'Party Name', 'Category', 'Gross Wt', 'Net Wt', 'Pcs', 'Taxable', 'GST', 'Bill Amt']];
    const rowsPage1 = [
      ['SL/101', '21-11-2026', 'Riddhi Jewellers', 'Necklace', '45.200', '42.850', '2', '298,400.00', '8,952.00', '307,352.00'],
      ['SL/102', '21-11-2026', 'Sonal Ornaments', 'Bangles', '32.100', '32.100', '4', '224,700.00', '6,741.00', '231,441.00'],
      ['SL/103', '22-11-2026', 'Vardhman Gems', 'Ring', '12.450', '10.900', '3', '94,200.00', '2,826.00', '97,026.00'],
      ['SL/104', '22-11-2026', 'Mahavir Bullion', 'Chain', '28.000', '28.000', '2', '196,000.00', '5,880.00', '201,880.00'],
      ['SL/105', '23-11-2026', 'Ananya Boutique', 'Earrings', '18.600', '16.400', '6', '131,500.00', '3,945.00', '135,445.00'],
    ];
    const rowsPage2 = [
      ['SL/106', '24-11-2026', 'Keshav Jewels', 'Bracelet', '24.800', '23.100', '2', '168,900.00', '5,067.00', '173,967.00'],
      ['SL/107', '25-11-2026', 'Nidhi Exports', 'Pendant', '15.300', '13.950', '5', '118,400.00', '3,552.00', '121,952.00'],
      ['SL/108', '26-11-2026', 'Patel & Sons', 'Mangalsutra', '36.750', '34.200', '2', '245,600.00', '7,368.00', '252,968.00'],
    ];

    doc.setFontSize(14);
    doc.text('ORNATE ERP — MULTI-PAGE SALES REGISTER', 14, 15);
    autoTable(doc, {
      startY: 22,
      theme: 'plain',
      headStyles: { fontStyle: 'bold', textColor: [15, 23, 42] },
      head,
      body: rowsPage1,
    });

    doc.addPage();
    doc.setFontSize(14);
    doc.text('ORNATE ERP — MULTI-PAGE SALES REGISTER (CONTD.)', 14, 15);
    autoTable(doc, {
      startY: 22,
      theme: 'plain',
      headStyles: { fontStyle: 'bold', textColor: [15, 23, 42] },
      head,
      body: rowsPage2,
    });
  }

  return doc.output('arraybuffer');
}
