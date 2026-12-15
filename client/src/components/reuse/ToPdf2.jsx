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
        // Fit the ticket to the full page width, anchored top-left (0, 0),
        // never centred. On half paper (A5/A6) a centred ticket lands in
        // the middle of the sheet; top-left keeps it where the paper is.
        // If that width makes the ticket taller than the page, scale down
        // to fit one page, still anchored top-left.
        let imgWidth = pdfWidth;
        let imgHeight = canvas.height * pdfWidth / canvas.width;
        if (imgHeight > pdfHeight) {
          imgHeight = pdfHeight;
          imgWidth = canvas.width * pdfHeight / canvas.height;
        }
        pdf.addImage(imgData, 'PNG', 0, 0, imgWidth, imgHeight);
        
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


