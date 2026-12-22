import * as yup from "yup";
import QRCode from "qrcode";
import {
  activities,
  attendance,
  attendanceLeaveRequests,
  attendanceRegularizationRequests,
  clearLoginAttemptLockout,
  expenseAllocations,
  expenses,
  materialAllocations,
  materialCategories,
  materialRequests,
  materialUsageLogs,
  materials,
  findOwnerAccount,
  ownerProfiles,
  ownerAccounts,
  ownerAuditLogs,
  paymentRequests,
  payments,
  people,
  pushSubscriptions,
  readCompressedImage,
  readText,
  saveStore,
  siteVisits,
  updateClientCredential,
  updateEmployeeCredential,
  updateOwnerCredential,
  verifyClientCredential,
  verifyEmployeeCredential,
  verifyOwnerCredential,
  workRequests
} from "../../data/store";
import { failure, result } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { optionalPayloadInput, validateWithYup } from "../../security/validation";
import type { AuthenticatedSession } from "../auth/session";
import { updateAuthenticatedSession } from "../auth/session";
import { updatePerson } from "../people/service";

const profileBodySchema = yup.object({
  name: yup.string().trim().min(1).max(100).optional(),
  email: yup.string().trim().lowercase().email().max(254).optional(),
  phone: yup.mixed().test("profile-phone", "Phone number must be text or empty.", (value) =>
    value === undefined || value === null || typeof value === "string"
  ),
  image: optionalPayloadInput,
  currentPassword: yup.string().optional().max(256),
  newPassword: yup.string().optional().min(8).max(256),
  confirmPassword: yup.string().optional().max(256)
}).required();

type PublicProfile = {
  id: string;
  name: string;
  email: string;
  role: "Owner" | "Site Engineer" | "Project Manager" | "Client";
  phone: string;
  image: string | null;
};

function renameOwnerReferences(previousName: string, nextName: string) {
  const rename = (name: string) => name.toLowerCase() === previousName.toLowerCase() ? nextName : name;
  activities.forEach((item) => { item.actor = rename(item.actor); });
  attendanceLeaveRequests.forEach((item) => { if (item.reviewedBy) item.reviewedBy = rename(item.reviewedBy); });
  attendanceRegularizationRequests.forEach((item) => { if (item.reviewedBy) item.reviewedBy = rename(item.reviewedBy); });
  attendance.forEach((item) => {
    if (item.checkoutRegularization) item.checkoutRegularization.regularizedBy = rename(item.checkoutRegularization.regularizedBy);
  });
  expenseAllocations.forEach((item) => {
    item.assignedBy = rename(item.assignedBy);
    if (item.editedBy) item.editedBy = rename(item.editedBy);
  });
  expenses.forEach((item) => { item.submittedBy = rename(item.submittedBy); });
  materialAllocations.forEach((item) => {
    item.assignedBy = rename(item.assignedBy);
    if (item.editedBy) item.editedBy = rename(item.editedBy);
    if (item.returnedBy) item.returnedBy = rename(item.returnedBy);
  });
  materialCategories.forEach((item) => { if (item.createdBy) item.createdBy = rename(item.createdBy); });
  materialRequests.forEach((item) => {
    item.requestedBy = rename(item.requestedBy);
    if (item.reviewedBy) item.reviewedBy = rename(item.reviewedBy);
  });
  materialUsageLogs.forEach((item) => { if (item.loggedBy) item.loggedBy = rename(item.loggedBy); });
  materials.forEach((item) => { if (item.submittedBy) item.submittedBy = rename(item.submittedBy); });
  ownerAuditLogs.forEach((item) => { item.ownerName = rename(item.ownerName); });
  paymentRequests.forEach((item) => {
    item.requestedBy = rename(item.requestedBy);
    if (item.editedBy) item.editedBy = rename(item.editedBy);
  });
  payments.forEach((item) => {
    item.recordedBy = rename(item.recordedBy);
    if (item.editedBy) item.editedBy = rename(item.editedBy);
  });
  siteVisits.forEach((item) => { item.engineer = rename(item.engineer); });
  workRequests.forEach((item) => { if (item.reviewedBy) item.reviewedBy = rename(item.reviewedBy); });
}

function findProfile(role: string, email: string): PublicProfile | undefined {
  const normalizedEmail = email.trim().toLowerCase();
  const ownerAccount = role === "owner" ? findOwnerAccount(normalizedEmail) : undefined;
  if (ownerAccount) {
    const ownerProfile = ownerProfiles[ownerAccount.email] ??= { phone: "", image: "" };
    return {
      id: `owner-${ownerAccount.email}`,
      name: ownerAccount.name,
      email: ownerAccount.email,
      role: "Owner",
      phone: ownerProfile.phone,
      image: ownerProfile.image || null
    };
  }

  const personRole = role === "employee" ? "Site Engineer" : role === "project_manager" ? "Project Manager" : role === "client" ? "Client" : null;
  if (!personRole) return undefined;
  const person = people.find((item) => item.email.toLowerCase() === normalizedEmail && item.role === personRole);
  if (!person) return undefined;
  return {
    id: person.id,
    name: person.name,
    email: person.email,
    role: person.role,
    phone: person.phone ?? "",
    image: person.image ?? null
  };
}

export async function updateMyProfile(
  role: string,
  email: string,
  body: unknown,
  session?: AuthenticatedSession,
  authorization?: string,
  cookieHeader?: string
) {
  const validation = validateWithYup<{
    name?: string;
    email?: string;
    phone?: unknown;
    image?: unknown;
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>(profileBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  const profile = findProfile(role, email);
  if (!profile) return failure(404, "Profile not found.");
  const input = validation.value!;

  const identityUpdateRequested = Object.hasOwn(input, "name") || Object.hasOwn(input, "email");
  let updatedProfile = profile;
  if (identityUpdateRequested) {
    if (!session) return failure(401, "Sign in again before changing your profile.");
    if (session.email.toLowerCase() !== profile.email.toLowerCase()) {
      return failure(403, "You can only change your own profile.");
    }
    const sessionRoleMatchesProfile =
      (session.role === "owner" && profile.role === "Owner") ||
      (session.role === "employee" && profile.role === "Site Engineer") ||
      (session.role === "project_manager" && profile.role === "Project Manager") ||
      (session.role === "client" && profile.role === "Client");
    if (!sessionRoleMatchesProfile) return failure(403, "The signed-in account role does not match this profile.");

    const nextName = Object.hasOwn(input, "name") ? input.name?.trim() : profile.name;
    const nextEmail = Object.hasOwn(input, "email") ? input.email?.trim().toLowerCase() : profile.email.toLowerCase();
    if (!nextName || nextName.length > 100) return failure(400, "Enter a valid name with 1 to 100 characters.");
    if (!nextEmail || nextEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      return failure(400, "Enter a valid email address.");
    }
    if (people.some((person) => person.id !== (profile.role === "Owner" ? "" : profile.id) &&
      person.email.toLowerCase() === nextEmail)) {
      return failure(409, "A person with this email already exists.");
    }
    if (profile.role !== "Owner" && ownerAccounts.some((account) =>
      account.email.toLowerCase() === nextEmail
    )) {
      return failure(409, "A person with this email already exists.");
    }
    if (profile.role !== "Owner" && people.some((person) =>
      person.id !== profile.id && person.role === profile.role && person.name.toLowerCase() === nextName.toLowerCase()
    )) {
      return failure(409, "A person with this name already exists for this role.");
    }

    if (profile.role === "Owner") {
      if (ownerAccounts.some((account) => account.email !== profile.email.toLowerCase() &&
        account.email.toLowerCase() === nextEmail)) {
        return failure(409, "A person with this email already exists.");
      }
      const ownerAccount = findOwnerAccount(profile.email);
      if (!ownerAccount) return failure(404, "Account credentials not found.");
      const previousEmail = ownerAccount.email;
      const previousName = ownerAccount.name;
      if (previousEmail !== nextEmail) {
        const profileExtras = ownerProfiles[previousEmail];
        delete ownerProfiles[previousEmail];
        if (profileExtras) ownerProfiles[nextEmail] = profileExtras;
        ownerAccount.email = nextEmail;
      }
      ownerAccount.name = nextName;
      renameOwnerReferences(previousName, nextName);
    } else {
      const personUpdate = updatePerson(profile.id, { name: nextName, email: nextEmail });
      if (personUpdate.status && personUpdate.status >= 400) return personUpdate;
      updatedProfile = { ...profile, name: nextName, email: nextEmail };
    }

    const updatedSessionRole = session.role;
    pushSubscriptions.forEach((subscription) => {
      if (subscription.role === updatedSessionRole &&
        subscription.userEmail?.toLowerCase() === profile.email.toLowerCase()) {
        subscription.userEmail = nextEmail;
        subscription.userName = nextName;
      }
    });
    await updateAuthenticatedSession(authorization, cookieHeader, {
      name: nextName,
      email: nextEmail,
      role: session.role
    });
    await saveStore();
    updatedProfile = {
      ...updatedProfile,
      name: nextName,
      email: nextEmail
    };
  }

  const passwordUpdateRequested = Object.hasOwn(input, "currentPassword") ||
    Object.hasOwn(input, "newPassword") ||
    Object.hasOwn(input, "confirmPassword");
  if (passwordUpdateRequested) {
    if (!session) return failure(401, "Sign in again before changing your password.");
    if (session.email.toLowerCase() !== profile.email.toLowerCase()) {
      return failure(403, "You can only change your own password.");
    }
    const sessionRoleMatchesProfile =
      (session.role === "owner" && profile.role === "Owner") ||
      (session.role === "employee" && profile.role === "Site Engineer") ||
      (session.role === "project_manager" && profile.role === "Project Manager") ||
      (session.role === "client" && profile.role === "Client");
    if (!sessionRoleMatchesProfile) return failure(403, "The signed-in account role does not match this profile.");
    if (!input.currentPassword || !input.newPassword || !input.confirmPassword) {
      return failure(400, "Enter your current password, new password, and confirmation.");
    }
    if (input.newPassword.length < 8 || input.newPassword.length > 256 || !input.newPassword.trim()) {
      return failure(400, "New password must be at least 8 characters.");
    }
    if (input.newPassword !== input.confirmPassword) {
      return failure(400, "New password and confirmation do not match.");
    }

    const normalizedEmail = session.email.trim().toLowerCase();
    let currentPasswordValid = false;
    let updated = false;
    if (session.role === "owner") {
      currentPasswordValid = verifyOwnerCredential(normalizedEmail, input.currentPassword);
      if (currentPasswordValid) updated = updateOwnerCredential(normalizedEmail, input.newPassword);
    } else if (session.role === "employee" || session.role === "project_manager") {
      currentPasswordValid = verifyEmployeeCredential(normalizedEmail, input.currentPassword);
      if (currentPasswordValid) updated = updateEmployeeCredential(normalizedEmail, input.newPassword);
    } else {
      currentPasswordValid = verifyClientCredential(normalizedEmail, input.currentPassword);
      if (currentPasswordValid) updated = updateClientCredential(normalizedEmail, input.newPassword);
    }
    if (!currentPasswordValid) return failure(401, "Current password is incorrect.");
    if (!updated) return failure(404, "Account credentials not found.");
    await clearLoginAttemptLockout(normalizedEmail);
    await saveStore();
  }

  const profileFieldUpdateRequested = Object.hasOwn(input, "phone") || Object.hasOwn(input, "image");
  if (passwordUpdateRequested && !profileFieldUpdateRequested) {
    return result({ status: "ok", profile: updatedProfile });
  }
  if (!passwordUpdateRequested && !profileFieldUpdateRequested && identityUpdateRequested) {
    return result({ profile: updatedProfile });
  }

  if (profile.role !== "Owner" && profile.role !== "Site Engineer" &&
    profile.role !== "Project Manager" && profile.role !== "Client") {
    if (!passwordUpdateRequested) return failure(403, "This profile cannot be updated.");
  }
  let phone = profile.phone;
  if (Object.hasOwn(input, "phone")) {
    const inputPhone = input.phone === "" || input.phone === null ? "" : readText(input.phone);
    if (inputPhone === null) return failure(400, "Enter a valid phone number.");
    phone = inputPhone;
    const digits = phone.replace(/\D/g, "");
    if (phone && (!/^\+?[\d\s().-]+$/.test(phone) || digits.length < 7 || digits.length > 15)) {
      return failure(400, "Enter a valid phone number with 7 to 15 digits.");
    }
  }
  let image: string | undefined;
  if (Object.hasOwn(input, "image")) {
    if (input.image === null || input.image === "") image = "";
    else {
      const compressedImage = readCompressedImage(input.image);
      if (!compressedImage) return failure(400, "Choose a valid compressed JPEG profile photo no larger than 500 KB.");
      try {
        image = await uploadBase64Image(compressedImage, "profiles");
      } catch (error) {
        return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Profile photo could not be uploaded.");
      }
    }
  }
  if (role === "owner") {
    const ownerProfile = ownerProfiles[updatedProfile.email.toLowerCase()] ??= { phone: "", image: "" };
    if (Object.hasOwn(input, "phone")) {
      if (ownerProfile.phone !== phone) ownerProfile.phoneVerified = false;
      ownerProfile.phone = phone;
    }
    if (image !== undefined) ownerProfile.image = image;
  }
  else {
    const person = people.find((item) => item.id === profile.id);
    if (!person) return failure(404, "Profile not found.");
    if (Object.hasOwn(input, "phone")) {
      if (person.phone !== phone) person.phoneVerified = false;
      person.phone = phone;
    }
    if (image !== undefined) person.image = image;
  }
  await saveStore();
  return result({
    profile: {
      ...updatedProfile,
      phone,
      image: image === undefined ? updatedProfile.image : image || null
    }
  });
}

export async function getMyProfile(role: string, email: string, origin: string) {
  const profile = findProfile(role, email);
  if (!profile) return failure(404, "Profile not found.");

  let qrCode: string | null = null;
  if (profile.role === "Owner" || profile.role === "Site Engineer" || profile.role === "Project Manager") {
    const baseUrl = new URL(origin);
    if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") {
      return failure(400, "A valid profile link address is required.");
    }
    const publicUrl = new URL(`/profile/${encodeURIComponent(profile.id)}`, baseUrl).toString();
    qrCode = await QRCode.toDataURL(publicUrl, { errorCorrectionLevel: "M", margin: 2, width: 256 });
  }

  return result({ profile, qrCode });
}

export function getPublicProfile(id: string) {
  const ownerAccount = id.startsWith("owner-")
    ? findOwnerAccount(id.slice("owner-".length))
    : id === "owner" ? ownerAccounts[0] : undefined;
  if (ownerAccount) {
    const ownerProfile = ownerProfiles[ownerAccount.email] ??= { phone: "", image: "" };
    return result({
      profile: {
        id,
        name: ownerAccount.name,
        email: ownerAccount.email,
        role: "Owner",
        phone: ownerProfile.phone,
        image: ownerProfile.image || null
      },
      qrCode: null
    });
  }

  const person = people.find((item) =>
    item.id === id && (item.role === "Site Engineer" || item.role === "Project Manager")
  );
  if (!person) return failure(404, "This public profile is not available.");
  return result({
    profile: {
      id: person.id,
      name: person.name,
      email: person.email,
      role: person.role,
      phone: person.phone ?? "",
      image: person.image ?? null
    },
    qrCode: null
  });
}

export function getWorkspaceOwnerContacts() {
  return result({
    owners: ownerAccounts.map((ownerAccount) => {
      const ownerProfile = ownerProfiles[ownerAccount.email.toLowerCase()] ??= { phone: "", image: "" };
      return {
        id: `owner-${ownerAccount.email}`,
        name: ownerAccount.name,
        phone: ownerProfile.phone
      };
    })
  });
}
