const template = (filename, label) => ({ filename, label, url: `/templates/cpcb/${encodeURIComponent(filename)}?v=20261203-uom-description` });

const templates = {
  brandowner: {
    purchase: [template('Brand Owner_Procurement_Template 1.xlsx', 'Purchase template')],
    sales: [template('Brand Owner Statewise format.xlsx', 'Statewise sales template')]
  },
  importer: {
    purchase: [template('Importer_Procurement_Template 1.xlsx', 'Domestic purchase template'), template('Importer procurement-bulk-entry-template.xlsx', 'Import purchase template')],
    sales: [template('Importer_domestic_Sales_Template.xlsx', 'Domestic sales template'), template('Importer_export_Sales_Template.xlsx', 'Export sales template')]
  },
  producer: {
    purchase: [template('Producer_Procurement_Template 1.xlsx', 'Purchase template')],
    sales: [template('Producer_domestic_Sales_Template.xlsx', 'Domestic sales template'), template('Producer_export_Sales_Template.xlsx', 'Export sales template')]
  }
};

export function getPortalDataTemplates(applicantType, dataType = 'purchase') {
  const key = String(applicantType || '').toLowerCase().replace(/[^a-z]/g, '');
  const applicant = Object.keys(templates).find(type => key === type || key.startsWith(type));
  return templates[applicant]?.[dataType] || [];
}
