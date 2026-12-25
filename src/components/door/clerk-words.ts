import type { ComponentProps } from "react";
import type { ClerkProvider } from "@clerk/nextjs";

/** Lines Clerk's forms have today that the types of our version of the package do not list yet */
const NEWER_WORDS = {
  formFieldAction__showPassword: "ให้เห็นรหัสผ่าน",
  formFieldAction__hidePassword: "ซ่อนรหัสผ่าน",
};
const NEWER_ERRORS = { oauth_access_denied: "ยังไม่ได้เชื่อมกับ Google ลองอีกครั้ง หรือใช้อีเมลก็ได้" };

/**
 * What Clerk's own forms say in the new look. Without it they speak English, as they do in the old look.
 * One line serves both signing in and signing up, so the Google button cannot name which of the two it does.
 */
export const CLERK_WORDS: ComponentProps<typeof ClerkProvider>["localization"] = {
  locale: "th-TH",
  backButton: "กลับ",
  dividerText: "หรือ",
  socialButtonsBlockButton: "ไปต่อด้วย {{provider|titleize}}",
  formButtonPrimary: "ต่อไป",
  formButtonPrimary__verify: "ยืนยัน",
  footerActionLink__useAnotherMethod: "ใช้วิธีอื่น",
  formFieldAction__forgotPassword: "ลืมรหัสผ่าน",
  ...NEWER_WORDS,
  formFieldLabel__emailAddress: "อีเมล",
  formFieldLabel__emailAddress_username: "อีเมลหรือชื่อผู้ใช้",
  formFieldLabel__password: "รหัสผ่าน",
  formFieldLabel__newPassword: "รหัสผ่านใหม่",
  formFieldLabel__confirmPassword: "รหัสผ่านใหม่อีกครั้ง",
  formFieldLabel__signOutOfOtherSessions: "ออกจากระบบในเครื่องอื่นทั้งหมด",
  formFieldLabel__firstName: "ชื่อ",
  formFieldLabel__lastName: "นามสกุล",
  formFieldLabel__username: "ชื่อผู้ใช้",
  formFieldLabel__phoneNumber: "เบอร์โทร",
  formFieldInputPlaceholder__emailAddress: "name@example.com",
  formFieldInputPlaceholder__emailAddress_username: "name@example.com",
  formFieldInputPlaceholder__password: "รหัสผ่านของคุณ",
  formFieldInputPlaceholder__signUpPassword: "ตั้งรหัสผ่าน",
  formFieldHintText__optional: "ไม่ใส่ก็ได้",
  formFieldError__matchingPasswords: "รหัสผ่านตรงกันแล้ว",
  formFieldError__notMatchingPasswords: "รหัสผ่านสองช่องยังไม่ตรงกัน",
  formFieldError__verificationLinkExpired: "ลิงก์นี้หมดอายุแล้ว ขอลิงก์ใหม่ได้เลย",
  signInEnterPasswordTitle: "ใส่รหัสผ่าน",
  signIn: {
    start: { title: "เข้าสู่ระบบ", subtitle: "", actionText: "ยังไม่มีบัญชี", actionLink: "ทดลองใช้ฟรี", actionLink__use_email: "ใช้อีเมล" },
    password: { title: "ใส่รหัสผ่าน", subtitle: "รหัสผ่านของบัญชีนี้", actionLink: "ใช้วิธีอื่น" },
    emailCode: { title: "ดูรหัสในอีเมล", subtitle: "ส่งรหัสไปที่อีเมลนี้แล้ว", formTitle: "รหัสจากอีเมล", resendButton: "ยังไม่ได้รหัส ส่งใหม่" },
    forgotPasswordAlternativeMethods: { title: "ลืมรหัสผ่าน", label__alternativeMethods: "หรือเข้าด้วยวิธีอื่น", blockButton__resetPassword: "ตั้งรหัสผ่านใหม่" },
    forgotPassword: { title: "ตั้งรหัสผ่านใหม่", subtitle: "", subtitle_email: "ใส่รหัสที่ส่งไปทางอีเมลก่อน", formTitle: "รหัสจากอีเมล", resendButton: "ยังไม่ได้รหัส ส่งใหม่" },
    resetPassword: { title: "ตั้งรหัสผ่านใหม่", formButtonPrimary: "ใช้รหัสผ่านนี้", successMessage: "เปลี่ยนรหัสผ่านแล้ว กำลังพาเข้าระบบ", requiredMessage: "ต้องตั้งรหัสผ่านใหม่ก่อน เพื่อความปลอดภัยของบัญชี" },
    alternativeMethods: {
      title: "ใช้วิธีอื่น", subtitle: "เลือกวิธีเข้าสู่ระบบ", actionText: "เข้าด้วยวิธีเหล่านี้ไม่ได้", actionLink: "ขอความช่วยเหลือ",
      blockButton__emailCode: "ส่งรหัสไปที่ {{identifier}}", blockButton__emailLink: "ส่งลิงก์ไปที่ {{identifier}}", blockButton__password: "ใช้รหัสผ่าน",
      getHelp: { title: "ขอความช่วยเหลือ", content: "เข้าบัญชีไม่ได้ เขียนอีเมลหาเราได้ เราจะช่วยให้เข้าได้เร็วที่สุด", blockButton__emailSupport: "เขียนอีเมลหาเรา" },
    },
    noAvailableMethods: { title: "เข้าสู่ระบบไม่ได้", subtitle: "มีบางอย่างผิดพลาด", message: "บัญชีนี้ยังไม่มีวิธีเข้าสู่ระบบที่ใช้ได้" },
  },
  signUp: {
    start: { title: "สมัครใช้งาน", subtitle: "", actionText: "มีบัญชีแล้ว", actionLink: "เข้าสู่ระบบ" },
    emailCode: { title: "ดูรหัสในอีเมล", subtitle: "ใส่รหัสที่ส่งไปที่อีเมลนี้", formTitle: "รหัสจากอีเมล", formSubtitle: "", resendButton: "ยังไม่ได้รหัส ส่งใหม่" },
    continue: { title: "อีกนิดเดียว", subtitle: "กรอกส่วนที่ขาดให้ครบ", actionText: "มีบัญชีแล้ว", actionLink: "เข้าสู่ระบบ" },
  },
  unstable__errors: {
    form_identifier_not_found: "ยังไม่มีบัญชีที่ใช้อีเมลนี้ ลองดูตัวสะกด หรือสมัครใหม่",
    form_identifier_exists__email_address: "อีเมลนี้มีบัญชีแล้ว เข้าสู่ระบบได้เลย",
    form_param_format_invalid__email_address: "อีเมลยังไม่ถูก ลองดูตัวสะกดอีกครั้ง",
    form_param_nil: "ช่องนี้ยังว่างอยู่",
    form_password_incorrect: "รหัสผ่านไม่ถูก ลองใหม่ หรือใช้วิธีอื่น",
    form_password_or_identifier_incorrect: "อีเมลหรือรหัสผ่านไม่ถูก ลองใหม่ หรือใช้วิธีอื่น",
    form_password_length_too_short: "รหัสผ่านสั้นไป ต้องยาวอย่างน้อย 8 ตัว",
    form_password_not_strong_enough: "รหัสผ่านนี้เดาง่ายไป ลองให้ยาวขึ้น",
    form_password_pwned: "รหัสผ่านนี้เคยหลุดจากเว็บอื่น ใช้รหัสอื่นจะปลอดภัยกว่า",
    form_password_pwned__sign_in: "รหัสผ่านนี้เคยหลุดจากเว็บอื่น ตั้งรหัสผ่านใหม่ก่อนนะ",
    form_code_incorrect: "รหัสไม่ถูก ลองใส่ใหม่ หรือขอรหัสใหม่",
    form_email_address_blocked: "ใช้อีเมลชั่วคราวไม่ได้ ใช้อีเมลจริงของคุณนะ",
    ...NEWER_ERRORS,
    captcha_invalid: "ตรวจว่าเป็นคนจริงไม่ผ่าน เปิดหน้านี้ใหม่แล้วลองอีกครั้ง",
    captcha_unavailable: "ตรวจว่าเป็นคนจริงไม่ได้ เปิดหน้านี้ใหม่แล้วลองอีกครั้ง",
    passwordComplexity: { sentencePrefix: "รหัสผ่านต้องมี", minimumLength: "{{length}} ตัวขึ้นไป", maximumLength: "ไม่เกิน {{length}} ตัว", requireLowercase: "ตัวพิมพ์เล็ก", requireUppercase: "ตัวพิมพ์ใหญ่", requireNumbers: "ตัวเลข", requireSpecialCharacter: "เครื่องหมายพิเศษ" },
    zxcvbn: { goodPassword: "รหัสผ่านนี้ใช้ได้", couldBeStronger: "รหัสผ่านนี้ใช้ได้ ถ้ายาวขึ้นอีกจะปลอดภัยกว่า", notEnough: "รหัสผ่านนี้เดาง่ายไป" },
  },
};
