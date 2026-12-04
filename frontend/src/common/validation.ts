import * as yup from "yup";

export const signInSchema = yup.object({
  email: yup.string().trim().lowercase().email("Enter a valid email address.").max(254).required("Email is required."),
  password: yup.string().required("Password is required.").min(8, "Password must be at least 8 characters.").max(256)
}).required();

export const ownerSetupSchema = yup.object({
  setupCode: yup.string().trim().required("One-time setup code is required."),
  owners: yup.array().of(yup.object({
    name: yup.string().trim().required("Owner name is required.").max(100),
    email: yup.string().trim().lowercase().email("Enter a valid owner email.").max(254).required(),
    phone: yup.string().trim().matches(/^\d{10}$/u, "Enter a 10-digit India phone number.").required(),
    password: yup.string().required("Owner password is required.").min(8, "Owner password must be at least 8 characters.").max(256)
  }).required()).length(2).required()
}).required();

export const sendCodeSchema = yup.object({
  challengeId: yup.string().trim().required(),
  phone: yup.string().trim().matches(/^\d{10}$/u).optional()
}).required();

export const verifyCodeSchema = yup.object({
  challengeId: yup.string().trim().required(),
  code: yup.string().trim().matches(/^\d{4,10}$/u, "Enter the verification code.").required()
}).required();

export const personCreateSchema = yup.object({
  name: yup.string().trim().required("Name is required.").max(100),
  email: yup.string().trim().lowercase().email("Enter a valid email address.").max(254).required("Email is required."),
  phone: yup.string().trim().matches(/^\d{10}$/u, "Enter a 10-digit India phone number.").required("Phone number is required."),
  role: yup.string().oneOf(["Client", "Site Engineer", "Project Manager"]).required(),
  project: yup.string().trim().optional(),
  password: yup.string().required("Password is required.").min(8, "Password must be at least 8 characters.").max(256)
}).required();

export async function validateForm<T>(schema: yup.ObjectSchema<Record<string, unknown>>, value: unknown): Promise<T> {
  return await schema.strict(true).noUnknown(true).validate(value, { abortEarly: true }) as T;
}
