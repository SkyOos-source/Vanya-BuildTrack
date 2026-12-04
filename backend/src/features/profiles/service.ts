import * as yup from "yup";
import QRCode from "qrcode";
import { findOwnerAccount, ownerProfiles, ownerAccounts, people, readCompressedImage, readText } from "../../data/store";
import { failure, result } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { optionalPayloadInput, validateWithYup } from "../../security/validation";

const profileBodySchema = yup.object({
  phone: yup.mixed().test("profile-phone", "Phone number must be text or empty.", (value) =>
    value === undefined || value === null || typeof value === "string"
  ),
  image: optionalPayloadInput
}).required();

type PublicProfile = {
  id: string;
  name: string;
  email: string;
  role: "Owner" | "Site Engineer" | "Project Manager" | "Client";
  phone: string;
  image: string | null;
};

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

export async function updateMyProfile(role: string, email: string, body: unknown) {
  const validation = validateWithYup<{ phone?: unknown; image?: unknown }>(profileBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  const profile = findProfile(role, email);
  if (!profile) return failure(404, "Profile not found.");
  if (profile.role !== "Owner" && profile.role !== "Site Engineer") {
    return failure(403, "Only owner and site engineer profiles can be updated.");
  }
  const input = validation.value!;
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
    const ownerProfile = ownerProfiles[profile.email.toLowerCase()] ??= { phone: "", image: "" };
    if (Object.hasOwn(input, "phone")) {
      if (ownerProfile.phone !== phone) ownerProfile.phoneVerified = false;
      ownerProfile.phone = phone;
    }
    if (image !== undefined) ownerProfile.image = image;
  }
  else {
    const person = people.find((item) => item.email.toLowerCase() === email.trim().toLowerCase() && item.role === "Site Engineer");
    if (!person) return failure(404, "Profile not found.");
    if (Object.hasOwn(input, "phone")) {
      if (person.phone !== phone) person.phoneVerified = false;
      person.phone = phone;
    }
    if (image !== undefined) person.image = image;
  }
  return result({ profile: { ...profile, phone, image: image === undefined ? profile.image : image || null } });
}

export async function getMyProfile(role: string, email: string, origin: string) {
  const profile = findProfile(role, email);
  if (!profile) return failure(404, "Profile not found.");

  let qrCode: string | null = null;
  if (profile.role === "Owner" || profile.role === "Site Engineer") {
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

  const person = people.find((item) => item.id === id && item.role === "Site Engineer");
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
