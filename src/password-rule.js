// One password rule, one set of sentences, shared by the page and the server.
//
// The point is that the sentence a person reads is the reason the server actually refused.
// A form that promises one rule and then blames something else is worse than a strict rule,
// because the person fixes the wrong thing and fails again.
export const MIN_PASSWORD = 10;

// The rule, said once, where the person is typing.
export const RULE = {
  ar: `كلمة المرور ${MIN_PASSWORD} أحرف على الأقل`,
  en: `At least ${MIN_PASSWORD} characters`,
};

// The reasons, one sentence each.
export const REASONS = {
  password_rule: {
    ar: `كلمة المرور لازم تكون ${MIN_PASSWORD} أحرف على الأقل.`,
    en: `The password has to be at least ${MIN_PASSWORD} characters.`,
  },
  code_wrong: {
    ar: 'الكود غير صحيح. جرّب الكود الحالي من التطبيق، أو كود استرجاع لم تستخدمه.',
    en: 'That code is not right. Try the current code from the app, or a recovery code you have not used.',
  },
  code_expired: {
    ar: 'انتهت مهلة الكود. ابدأ الدخول من الأول.',
    en: 'That step timed out. Start the sign-in again.',
  },
  bad_credentials: {
    ar: 'البريد أو كلمة المرور غير صحيحة.',
    en: 'Wrong email or password.',
  },
  google_no_account: {
    ar: 'مفيش حساب قيد بالبريد ده. أنشئ حساب الشركة أولًا، وبعدها الدخول بجوجل هيفتحه.',
    en: 'No Qayd account holds that address. Create the company account first, then Google will open it.',
  },
  google_linked_elsewhere: {
    ar: 'البريد ده مربوط بحساب جوجل تاني. ادخل بكلمة المرور، أو اطلب من صاحب الشركة فصل الربط.',
    en: 'That address is already tied to a different Google account. Sign in with the password, or ask the company owner to unlink it.',
  },
  google_failed: {
    ar: 'الدخول بجوجل لم يكتمل. جرّب تاني، أو ادخل بكلمة المرور.',
    en: 'The Google sign-in did not finish. Try again, or sign in with the password.',
  },
  email_taken: {
    ar: 'هذا البريد مسجل بالفعل. سجّل الدخول به أو استخدم بريدًا آخر.',
    en: 'That email is already registered. Sign in with it, or use another one.',
  },
  email_invalid: {
    ar: 'أدخل بريدًا إلكترونيًا صحيحًا.',
    en: 'Enter a valid email address.',
  },
  company_name: {
    ar: 'أدخل اسم الشركة.',
    en: 'Enter the company name.',
  },
  session_required: {
    ar: 'سجّل الدخول للمتابعة.',
    en: 'Sign in to continue.',
  },
  // Anything the server did not anticipate says so, instead of blaming a field the person
  // may have filled in correctly.
  unexpected: {
    ar: 'تعذر إتمام العملية من جهتنا، ولم يتغير شيء في حسابك. جرّب مرة أخرى.',
    en: 'We could not complete that, and nothing in your account changed. Try again.',
  },
};

// null when the password passes, otherwise the reason code.
export function passwordProblem(password) {
  return String(password || '').length < MIN_PASSWORD ? 'password_rule' : null;
}

export function reason(code, lang) {
  const entry = REASONS[code] || REASONS.unexpected;
  return lang === 'en' ? entry.en : entry.ar;
}
