import { fieldsForCategory } from '../../../lib/issueCategoryFields.js';

/** C360 questions for the chosen ticket category. */
export default function HelpdeskCategoryFields({ category, values = {}, onChange, idPrefix = 'issue', enforceRequired = true }) {
  const fields = fieldsForCategory(category);
  if (!fields.length) return null;

  return (
    <div className="helpdesk-category-fields">
      {fields.map((field) => {
        const id = `${idPrefix}-${field.id}`;
        const required = enforceRequired && Boolean(field.required);
        const props = {
          id,
          value: values[field.id] || '',
          onChange: (e) => onChange(field.id, e.target.value),
          required,
          'aria-describedby': field.hint ? `${id}-hint` : undefined,
        };
        return (
          <div key={field.id} className={`form-field${field.type === 'textarea' ? ' helpdesk-category-fields__wide' : ''}`}>
            <label className="form-field__label" htmlFor={id}>
              {field.label}
              {required && <span className="form-field__required"> *</span>}
            </label>
            {field.type === 'select' ? (
              <select className="form-field__input" {...props}>
                <option value="">Pilih</option>
                {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : field.type === 'textarea' ? (
              <textarea className="form-field__input form-field__textarea" rows={2} maxLength={2000} placeholder={field.placeholder} {...props} />
            ) : (
              <input className="form-field__input" type={field.type} maxLength={field.type === 'text' ? 2000 : undefined} placeholder={field.placeholder} autoComplete="off" {...props} />
            )}
            {field.hint && <p id={`${id}-hint`} className="helpdesk-detail-desc helpdesk-detail-desc--sub">{field.hint}</p>}
          </div>
        );
      })}
    </div>
  );
}
