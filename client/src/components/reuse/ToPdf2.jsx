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
        // Fit the whole ticket on one page of the chosen paper size.
        const scale = Math.min(pdfWidth / canvas.width, pdfHeight / canvas.height);
        const imgWidth = canvas.width * scale;
        const imgHeight = canvas.height * scale;
        pdf.addImage(imgData, 'PNG', (pdfWidth - imgWidth) / 2, 0, imgWidth, imgHeight);
        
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


