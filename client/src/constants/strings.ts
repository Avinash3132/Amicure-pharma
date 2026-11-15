/**
 * App string constants (NFR-07 — English only in V1)
 * All user-facing strings go here, never hardcoded in components.
 */

export const STRINGS = {
  // App
  APP_NAME: "Amicure Pharma",
  APP_TAGLINE: "Your trusted pharmacy, at your door",

  // Auth
  AUTH_LOGIN_TITLE: "Welcome back",
  AUTH_LOGIN_SUBTITLE: "Enter your mobile number to get started",
  AUTH_PHONE_LABEL: "Mobile Number",
  AUTH_PHONE_PLACEHOLDER: "9876543210",
  AUTH_SEND_OTP: "Get OTP",
  AUTH_SENDING: "Sending…",
  AUTH_OTP_LABEL: "Enter OTP",
  AUTH_OTP_SUBTITLE: (phone: string) => `We've sent a 6-digit code to +91 ${phone}`,
  AUTH_VERIFY_OTP: "Verify & Continue",
  AUTH_VERIFYING: "Verifying…",
  AUTH_RESEND_OTP: "Resend OTP",
  AUTH_RESEND_IN: (seconds: number) => `Resend in ${seconds}s`,
  AUTH_CHANGE_NUMBER: "Change number",
  AUTH_LOCKOUT_MESSAGE: (minutes: number) =>
    `Too many failed attempts. Please try again in ${minutes} minute${minutes !== 1 ? "s" : ""}.`,
  AUTH_INVALID_OTP: "Incorrect code. Please try again.",
  AUTH_EXPIRED_OTP: "This code has expired. Please request a new one.",
  AUTH_RATE_LIMITED: "Too many requests. Please wait before requesting another code.",
  AUTH_SESSION_EXPIRED: "Your session has expired. Please log in again.",

  // Navigation
  NAV_HOME: "Home",
  NAV_ORDERS: "My Orders",
  NAV_CART: "Cart",
  NAV_PROFILE: "Profile",
  NAV_DASHBOARD: "Dashboard",
  NAV_INVENTORY: "Inventory",
  NAV_PRESCRIPTIONS: "Prescriptions",
  NAV_ANALYTICS: "Analytics",
  NAV_SETTINGS: "Settings",
  NAV_ADMIN: "Admin",

  // Pharmacy roles
  NAV_ORDERS_QUEUE: "Orders",
  NAV_STOCK: "Stock",

  // Generic
  LOADING: "Loading…",
  ERROR_GENERIC: "Something went wrong. Please try again.",
  ERROR_NETWORK: "Network error. Please check your connection.",
  RETRY: "Try again",
  BACK: "Back",
  CONTINUE: "Continue",
  SAVE: "Save",
  CANCEL: "Cancel",
  LOGOUT: "Log out",

  // DDI
  DDI_PHARMACIST_REQUIRED: "Pharmacist review required",
  DDI_SEVERE_INTERACTION: "Severe drug interaction detected",
  DDI_UNCOVERED: "Pharmacist will verify this medicine",
  DDI_DISCLAIMER: "DEMO ONLY — NOT A CLINICAL REFERENCE",

  // Order
  ORDER_STATUS: {
    PENDING_PAYMENT: "Awaiting Payment",
    PENDING_PRESCRIPTION: "Awaiting Prescription",
    PLACED: "Order Placed",
    ACCEPTED: "Accepted",
    PACKED: "Packed",
    DISPATCHED: "Dispatched",
    DELIVERED: "Delivered",
    CANCELLED: "Cancelled",
    REJECTED: "Rejected",
    EXPIRED: "Expired",
  } as Record<string, string>,

  // Errors
  ERROR_FORBIDDEN: "You don't have permission to view this page.",
  ERROR_NOT_FOUND: "Page not found.",
} as const;
