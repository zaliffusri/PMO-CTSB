/**
 * Questions the C360 ticket form asks for each category.
 * Field ids are unique across categories, so a reclassified ticket keeps its earlier answers.
 */
const MAX_LENGTH = 2000;

export const ISSUE_CATEGORY_FIELDS = {
  defect: [
    { id: 'screen', label: 'Skrin atau menu', type: 'text', required: true, placeholder: 'Contoh: Cetak bil' },
    { id: 'started_on', label: 'Bila ia bermula', type: 'date' },
    {
      id: 'affected',
      label: 'Siapa yang terjejas',
      type: 'select',
      required: true,
      options: ['Saya sahaja', 'Satu unit atau jabatan', 'Semua pengguna'],
    },
    {
      id: 'error_message',
      label: 'Mesej ralat',
      type: 'text',
      placeholder: 'Salin mesej yang dipaparkan',
      hint: 'Lampirkan juga tangkapan skrin jika ada',
    },
  ],
  data: [
    { id: 'account_ref', label: 'No. akaun atau rujukan', type: 'text', required: true },
    { id: 'approved_by', label: 'Diluluskan oleh', type: 'text', required: true, placeholder: 'Nama dan jawatan pegawai' },
    { id: 'current_data', label: 'Data sekarang', type: 'textarea', required: true },
    { id: 'correct_data', label: 'Data yang betul', type: 'textarea', required: true },
  ],
  access: [
    {
      id: 'request_type',
      label: 'Jenis permohonan',
      type: 'select',
      required: true,
      options: ['Akaun baharu', 'Lupa kata laluan', 'Tukar peranan', 'Nyahaktif akaun'],
    },
    {
      id: 'affected_user',
      label: 'Nama pengguna terlibat',
      type: 'text',
      required: true,
      placeholder: 'Jangan tulis kata laluan di sini',
    },
  ],
  change_request: [
    { id: 'purpose', label: 'Tujuan perubahan', type: 'textarea', required: true, placeholder: 'Apa yang hendak dicapai' },
    { id: 'needed_by', label: 'Tarikh diperlukan', type: 'date' },
  ],
  report_check: [
    { id: 'report_name', label: 'Nama laporan', type: 'text', required: true, placeholder: 'Contoh: Laporan kutipan harian' },
    { id: 'report_period', label: 'Tempoh laporan', type: 'text', placeholder: 'Contoh: 1 hingga 30 November 2026' },
    {
      id: 'expected_output',
      label: 'Apa yang sepatutnya dipaparkan',
      type: 'textarea',
      required: true,
      placeholder: 'Angka atau maklumat yang betul, dan dari mana ia dikira',
    },
    {
      id: 'actual_output',
      label: 'Apa yang dipaparkan sekarang (isu)',
      type: 'textarea',
      required: true,
      placeholder: 'Angka atau maklumat yang salah dalam laporan',
    },
  ],
  data_analysis: [
    {
      id: 'data_needed',
      label: 'Data yang diperlukan',
      type: 'textarea',
      required: true,
      placeholder: 'Medan, tempoh dan format yang diperlukan',
    },
    {
      id: 'third_party',
      label: 'Nama pihak ketiga',
      type: 'text',
      required: true,
      placeholder: 'Nama syarikat atau agensi',
      hint: 'Siapa yang akan menerima data ini. Tulis "Tiada" jika untuk kegunaan PBT sendiri.',
    },
    {
      id: 'pdpa_nda',
      label: 'PDPA / NDA telah ditandatangani?',
      type: 'select',
      required: true,
      options: ['Ya', 'Belum', 'Tidak berkenaan'],
      hint: 'Jika ya, lampirkan salinan yang telah ditandatangani.',
    },
  ],
};

export function fieldsForCategory(category) {
  return Object.hasOwn(ISSUE_CATEGORY_FIELDS, category) ? ISSUE_CATEGORY_FIELDS[category] : [];
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanValue(field, raw) {
  const value = raw == null ? '' : String(raw).trim().slice(0, MAX_LENGTH);
  if (!value) return '';
  if (field.type === 'select') return field.options.includes(value) ? value : '';
  if (field.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : '';
  return value;
}

/** Keep only the answers that belong to this category. */
export function cleanCategoryDetails(category, input) {
  const source = isObject(input) ? input : {};
  const out = {};
  for (const field of fieldsForCategory(category)) {
    const value = cleanValue(field, source[field.id]);
    if (value) out[field.id] = value;
  }
  return out;
}

export function missingCategoryFields(category, details) {
  return fieldsForCategory(category).filter((f) => f.required && !details?.[f.id]).map((f) => f.label);
}

/** Replace the answers for this category and keep those given under an earlier one. */
export function mergeCategoryDetails(current, category, input) {
  const next = isObject(current) ? { ...current } : {};
  for (const field of fieldsForCategory(category)) delete next[field.id];
  return { ...next, ...cleanCategoryDetails(category, input) };
}

function displayValue(field, value) {
  if (field.type !== 'date') return String(value);
  const [year, month, day] = String(value).split('-');
  return `${day}/${month}/${year}`;
}

/** Answers to show, starting with the ticket's current category. */
export function categoryDetailRows(issue) {
  const details = isObject(issue?.category_details) ? issue.category_details : {};
  const current = fieldsForCategory(issue?.category);
  const earlier = Object.values(ISSUE_CATEGORY_FIELDS).flat().filter((f) => !current.includes(f));
  return [...current, ...earlier]
    .filter((f) => details[f.id])
    .map((f) => ({ id: f.id, label: f.label, value: displayValue(f, details[f.id]) }));
}

/** Ticket description plus the form answers, for the project team. */
export function issueDescriptionWithDetails(issue) {
  const answers = categoryDetailRows(issue).map((row) => `${row.label}: ${row.value}`).join('\n');
  return [issue?.description, answers].filter(Boolean).join('\n\n');
}
