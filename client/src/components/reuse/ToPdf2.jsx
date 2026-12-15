import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

const ToPdf2 = ({ contentIdName }) => {
  return new Promise((resolve, reject) => {
    const input = document.getElementById(contentIdName);

    html2canvas(input, { scale: 1 })
      .then((canvas) => {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const imgData = canvas.toDataURL('image/png');
        const paper = localStorage.getItem('weighwiz-paper-size') || 'a4';
        const format = paper === '80mm' ? [226.77, Math.max(226.77, canvas.height * 226.77 / canvas.width)] : paper;
        const pdf = new jsPDF('p', 'pt', format, true, false);

        const pdfWidth = pdf.internal.pageSize.width;
        const pdfHeight = pdf.internal.pageSize.height;
        // Safe inset margin inside the page: printers cannot print to the
        // paper edge, so a full-bleed ticket gets cut on A5/A6. Keep 24pt
        // (about 8mm) clear on all sides; 80mm roll uses a smaller 8pt.
        const margin = paper === '80mm' ? 8 : 24;
        const availWidth = pdfWidth - margin * 2;
        const availHeight = pdfHeight - margin * 2;
        // Fit the ticket inside the margin box, preserving aspect ratio,
        // anchored top-left at the margin, never centred, one page.
        const scale = Math.min(availWidth / canvas.width, availHeight / canvas.height);
        const imgWidth = canvas.width * scale;
        const imgHeight = canvas.height * scale;
        pdf.addImage(imgData, 'PNG', margin, margin, imgWidth, imgHeight);
        
        // Resolve the Promise with the PDF data
        const pdfData = pdf.output('blob');
        resolve(pdfData);
      })
      .catch((error) => {
        // Reject the Promise if an error occurs
        reject(error);
      });
  });
};

export default ToPdf2;


