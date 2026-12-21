import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import type { Role } from "./types";
import { roleId } from "./data";
import { compressImageFile, initials, withRetryGuidance } from "./utils";
import { apiFetch } from "./api";

type UserProfile = {
  id: string;
  name: string;
  email: string;
  role: string;
  phone: string;
  image: string | null;
};

type ProfileResponse = { profile: UserProfile; qrCode: string | null };
type LoadState = { profile: UserProfile; qrCode: string | null } | { error: string } | null;

function escapeVCard(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function createVCard(profile: UserProfile): { contact: string; filename: string } {
  const formattedName = escapeVCard(profile.name);
  const contact = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${formattedName}`,
    `N:;${formattedName};;;`,
    `EMAIL;TYPE=INTERNET:${escapeVCard(profile.email)}`,
    ...(profile.phone ? [`TEL;TYPE=CELL:${escapeVCard(profile.phone)}`] : []),
    `TITLE:${escapeVCard(profile.role)}`,
    "END:VCARD",
    ""
  ].join("\r\n");
  const filename = `${profile.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")}.vcf`;
  return { contact, filename };
}

function downloadVCard(contact: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([contact], { type: "text/vcard;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function saveContact(profile: UserProfile): Promise<void> {
  const { contact, filename } = createVCard(profile);
  if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") {
    downloadVCard(contact, filename);
    return;
  }
  const file = new File([contact], filename, { type: "text/vcard" });
  if (!navigator.canShare({ files: [file] })) {
    downloadVCard(contact, filename);
    return;
  }
  try {
    await navigator.share({ files: [file], title: profile.name });
  } catch (error) {
    if (
      error instanceof TypeError ||
      error instanceof DOMException && error.name === "NotAllowedError"
    ) {
      downloadVCard(contact, filename);
      return;
    }
    throw error;
  }
}

async function prepareProfilePhoto(file: File): Promise<string> {
  return compressImageFile(file, 512);
}

function ProfileDetails({ profile, qrCode, editable, onProfileImageChange, onProfileIdentityChange }: ProfileResponse & {
  editable?: { role: Role; email: string };
  onProfileImageChange?: (image: string | null) => void;
  onProfileIdentityChange?: (identity: { name: string; email: string }) => void;
}) {
  const [phone, setPhone] = useState(profile.phone);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [savedImage, setSavedImage] = useState(profile.image);
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [savingIdentity, setSavingIdentity] = useState(false);
  const [identityError, setIdentityError] = useState("");
  const [identitySuccess, setIdentitySuccess] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoUpdateInFlight = useRef(false);
  const passwordUpdateInFlight = useRef(false);
  const identityUpdateInFlight = useRef(false);

  useEffect(() => {
    setPhone(profile.phone);
    setSavedImage(profile.image);
    setName(profile.name);
    setEmail(profile.email);
  }, [profile.id, profile.phone, profile.image, profile.name, profile.email]);

  const updateProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || identityUpdateInFlight.current) return;
    identityUpdateInFlight.current = true;
    setSavingIdentity(true);
    setIdentityError("");
    setIdentitySuccess("");
    try {
      const response = await apiFetch(`/api/profiles/me?role=${encodeURIComponent(roleId(editable.role))}&email=${encodeURIComponent(editable.email)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), phone })
      });
      const result = await response.json() as { profile?: UserProfile; error?: string };
      if (!response.ok || !result.profile) throw new Error(result.error || `Profile update failed (${response.status})`);
      setName(result.profile.name);
      setEmail(result.profile.email);
      setPhone(result.profile.phone);
      editable.email = result.profile.email;
      setIdentitySuccess("Profile updated successfully.");
      setEditingProfile(false);
      onProfileIdentityChange?.({ name: result.profile.name, email: result.profile.email });
    } catch (error) {
      setIdentityError(withRetryGuidance(error instanceof Error ? error.message : "Profile update failed."));
    } finally {
      identityUpdateInFlight.current = false;
      setSavingIdentity(false);
    }
  };

  const selectPhoto = async (file: File | undefined) => {
    if (!file || !editable || photoUpdateInFlight.current) return;
    photoUpdateInFlight.current = true;
    setPhotoError("");
    setSavingPhoto(true);
    try {
      const image = await prepareProfilePhoto(file);
      const response = await apiFetch(`/api/profiles/me?role=${encodeURIComponent(roleId(editable.role))}&email=${encodeURIComponent(editable.email)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image })
      });
      const result = await response.json() as { profile?: UserProfile; error?: string };
      if (!response.ok || !result.profile) throw new Error(result.error || `Profile photo update failed (${response.status})`);
      setSavedImage(result.profile.image);
      onProfileImageChange?.(result.profile.image);
    } catch (error) {
      setPhotoError(withRetryGuidance(error instanceof Error ? error.message : "Profile photo update failed."));
    } finally {
      photoUpdateInFlight.current = false;
      setSavingPhoto(false);
      if (photoInput.current) photoInput.current.value = "";
    }
  };

  const updatePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || passwordUpdateInFlight.current) return;
    if (newPassword !== confirmPassword) {
      setPasswordError("New password and confirmation do not match.");
      return;
    }
    passwordUpdateInFlight.current = true;
    setChangingPassword(true);
    setPasswordError("");
    setPasswordSuccess("");
    try {
      const response = await apiFetch(`/api/profiles/me?role=${encodeURIComponent(roleId(editable.role))}&email=${encodeURIComponent(editable.email)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
      });
      const result = await response.json() as { status?: string; error?: string };
      if (!response.ok) throw new Error(result.error || `Password update failed (${response.status})`);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSuccess("Password changed successfully.");
    } catch (error) {
      setPasswordError(withRetryGuidance(error instanceof Error ? error.message : "Password update failed."));
    } finally {
      passwordUpdateInFlight.current = false;
      setChangingPassword(false);
    }
  };

  const displayedImage = savedImage;
  return <section className="panel account-profile-card">
    <div className="account-profile-identity">
      {editable ? <button className="account-profile-avatar-button" type="button" aria-label="Change profile photo" title="Change profile photo" disabled={savingPhoto} onClick={() => photoInput.current?.click()}>
        <span className="account-profile-avatar">{displayedImage ? <img src={displayedImage} alt="" /> : initials(profile.name)}</span>
        <span className="account-profile-avatar-camera" aria-hidden="true">{savingPhoto ? "…" : "📷"}</span>
      </button> : <span className="account-profile-avatar">{displayedImage ? <img src={displayedImage} alt={`${profile.name} profile`} /> : initials(profile.name)}</span>}
      {editable && <input ref={photoInput} className="account-profile-photo-input" type="file" accept="image/*" aria-label="Choose profile photo" onChange={(event) => void selectPhoto(event.currentTarget.files?.[0])} />}
      <div className="account-profile-identity-copy"><span className="panel-kicker">BUILDTRACK PROFILE</span><h2>{name}</h2><span className="account-profile-role">{profile.role}</span></div>
      {editable && !editingProfile && <button className="button button-outline account-profile-edit-button" type="button" onClick={() => {
        setName(profile.name);
        setEmail(profile.email);
        setPhone(profile.phone);
        setIdentityError("");
        setIdentitySuccess("");
        setEditingProfile(true);
      }}>Edit profile</button>}
    </div>
    {photoError && <p className="profile-load-error account-profile-photo-error" role="alert">{photoError}</p>}
    {!editingProfile && <dl className="account-profile-details">
      <div><dt>Email</dt><dd><a href={`mailto:${email}`}>{email}</a></dd></div>
      <div><dt>Phone</dt><dd>{phone ? <a href={`tel:${phone}`}>{phone}</a> : <span className="account-profile-missing">Not added</span>}</dd></div>
    </dl>}
    {editable && editingProfile && <form className="account-profile-identity-form" onSubmit={(event) => void updateProfile(event)}>
      <span className="panel-kicker">EDIT PROFILE</span>
      <div className="account-profile-identity-fields">
        <label htmlFor="profile-name">Name<input id="profile-name" type="text" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} minLength={1} maxLength={100} required /></label>
        <label htmlFor="profile-email">Email<input id="profile-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required /></label>
        <label htmlFor="profile-phone">Phone number<input id="profile-phone" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+91 98765 43210" pattern="\+?[\d\s().-]{7,20}" title="Enter a phone number with 7 to 15 digits." /></label>
      </div>
      <div className="account-profile-edit-actions">
        <button className="button button-primary" type="submit" disabled={savingIdentity}>{savingIdentity ? "Saving…" : "Save profile"}</button>
        <button className="button button-outline" type="button" disabled={savingIdentity} onClick={() => {
          setName(profile.name);
          setEmail(profile.email);
          setPhone(profile.phone);
          setIdentityError("");
          setEditingProfile(false);
        }}>Cancel</button>
      </div>
      {identityError && <p className="profile-load-error" role="alert">{identityError}</p>}
    </form>}
    {identitySuccess && <p className="account-profile-password-success" role="status">{identitySuccess}</p>}
    {editable && <form className="account-profile-password-form" onSubmit={(event) => void updatePassword(event)}>
      <span className="panel-kicker">CHANGE PASSWORD</span>
      <div className="account-profile-password-fields">
        <label htmlFor="profile-current-password">Current password<div className="account-profile-password-input"><input id="profile-current-password" type={showCurrentPassword ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /><button type="button" className="account-profile-password-toggle" aria-label={showCurrentPassword ? "Hide current password" : "Show current password"} title={showCurrentPassword ? "Hide password" : "Show password"} onClick={() => setShowCurrentPassword((visible) => !visible)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5C7 5 3.3 8.2 1.7 12c1.6 3.8 5.3 7 10.3 7s8.7-3.2 10.3-7C20.7 8.2 17 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" /></svg></button></div></label>
        <label htmlFor="profile-new-password">New password<div className="account-profile-password-input"><input id="profile-new-password" type={showNewPassword ? "text" : "password"} autoComplete="new-password" minLength={8} maxLength={256} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /><button type="button" className="account-profile-password-toggle" aria-label={showNewPassword ? "Hide new password" : "Show new password"} title={showNewPassword ? "Hide password" : "Show password"} onClick={() => setShowNewPassword((visible) => !visible)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5C7 5 3.3 8.2 1.7 12c1.6 3.8 5.3 7 10.3 7s8.7-3.2 10.3-7C20.7 8.2 17 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" /></svg></button></div></label>
        <label htmlFor="profile-confirm-password">Confirm new password<div className="account-profile-password-input"><input id="profile-confirm-password" type={showConfirmPassword ? "text" : "password"} autoComplete="new-password" minLength={8} maxLength={256} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required /><button type="button" className="account-profile-password-toggle" aria-label={showConfirmPassword ? "Hide confirmed password" : "Show confirmed password"} title={showConfirmPassword ? "Hide password" : "Show password"} onClick={() => setShowConfirmPassword((visible) => !visible)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5C7 5 3.3 8.2 1.7 12c1.6 3.8 5.3 7 10.3 7s8.7-3.2 10.3-7C20.7 8.2 17 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" /></svg></button></div></label>
      </div>
      <button className="button button-primary" type="submit" disabled={changingPassword}>{changingPassword ? "Changing…" : "Change password"}</button>
      {passwordError && <p className="profile-load-error" role="alert">{passwordError}</p>}
      {passwordSuccess && <p className="account-profile-password-success" role="status">{passwordSuccess}</p>}
    </form>}
    {qrCode && <aside className="account-profile-qr">
      <div><span className="panel-kicker">SHARE YOUR PROFILE</span><h3>Scan to view your details</h3><p>This QR code opens your public BuildTrack profile.</p><a className="button button-outline account-profile-qr-download" href={qrCode} download={`${profile.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "member"}-buildtrack-qr.png`}>↓ Download QR code</a></div>
      <img src={qrCode} alt={`QR code linking to ${profile.name}'s public profile`} />
    </aside>}
  </section>;
}

function useProfile(url: string): LoadState {
  const [state, setState] = useState<LoadState>(null);

  useEffect(() => {
    let active = true;
    setState(null);
    const loadProfile = async () => {
      try {
        const response = await apiFetch(url);
        const result = await response.json() as ProfileResponse & { error?: string };
        if (!response.ok || !result.profile) throw new Error(result.error || `Profile request failed (${response.status})`);
        if (active) setState({ profile: result.profile, qrCode: result.qrCode });
      } catch (error) {
        if (active) setState({ error: error instanceof Error ? error.message : "Unable to load this profile." });
      }
    };
    void loadProfile();
    return () => { active = false; };
  }, [url]);

  return state;
}

function ProfileLoadResult({ state, editable, onProfileImageChange, onProfileIdentityChange }: {
  state: LoadState;
  editable?: { role: Role; email: string };
  onProfileImageChange?: (image: string | null) => void;
  onProfileIdentityChange?: (identity: { name: string; email: string }) => void;
}) {
  if (!state) return <p className="profile-load-message" role="status">Loading profile…</p>;
  if ("error" in state) return <p className="profile-load-error" role="alert">{state.error}</p>;
  return <ProfileDetails profile={state.profile} qrCode={state.qrCode} editable={editable} onProfileImageChange={onProfileImageChange} onProfileIdentityChange={onProfileIdentityChange} />;
}

function PublicProfileLoadResult({ state }: { state: LoadState }) {
  const [saveError, setSaveError] = useState("");
  if (!state) return <p className="profile-load-message" role="status">Loading profile…</p>;
  if ("error" in state) return <p className="profile-load-error" role="alert">{state.error}</p>;
  const { profile } = state;
  const handleSaveContact = () => {
    setSaveError("");
    const showSaveError = (error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setSaveError("Your device blocked contact sharing. Make sure the app is up to date and open over HTTPS, then try again. You can also open the profile in Safari or Chrome.");
        return;
      }
      setSaveError(error instanceof Error ? error.message : "Unable to open the contact import flow.");
    };
    try {
      void saveContact(profile).catch(showSaveError);
    } catch (error) {
      showSaveError(error);
    }
  };
  return <section className="public-contact-card">
    <div className="public-contact-identity">
      <span className="public-contact-avatar">{profile.image ? <img src={profile.image} alt={`${profile.name} profile`} /> : initials(profile.name)}</span>
      <div><span className="panel-kicker">VANYA BUILDTRACK</span><h2>{profile.name}</h2><span>{profile.role}</span></div>
    </div>
    <div className="public-contact-details">
      <a href={`mailto:${profile.email}`}><span>Email</span><strong>{profile.email}</strong></a>
      {profile.phone && <a href={`tel:${profile.phone}`}><span>Phone</span><strong>{profile.phone}</strong></a>}
    </div>
    <button className="button button-primary public-contact-save" type="button" onClick={handleSaveContact}>Save to contacts</button>
    {saveError && <p className="profile-load-error" role="alert">{saveError}</p>}
  </section>;
}

export function AccountProfilePage({ role, email, onProfileImageChange, onProfileIdentityChange }: {
  role: Role;
  email: string;
  onProfileImageChange?: (image: string | null) => void;
  onProfileIdentityChange?: (identity: { name: string; email: string }) => void;
}) {
  const state = useProfile(`/api/profiles/me?role=${encodeURIComponent(roleId(role))}&email=${encodeURIComponent(email)}`);
  return <div className="profile-page-content"><ProfileLoadResult state={state} editable={{ role, email }} onProfileImageChange={onProfileImageChange} onProfileIdentityChange={onProfileIdentityChange} /></div>;
}

export function PublicProfilePage() {
  const { id = "" } = useParams();
  const state = useProfile(`/api/profiles/${encodeURIComponent(id)}`);
  const publicState = state && "error" in state ? state : state ? { ...state, qrCode: null } : null;

  return <main className="public-profile-page">
    <header className="public-profile-header">
      <Link to="/" className="public-profile-brand">Vanya <span>BuildTrack</span></Link>
      <span>PUBLIC PROFILE</span>
    </header>
    <div className="public-profile-content">
      <span className="eyebrow"><span className="eyebrow-dot" /> BUILDTRACK / VERIFIED PROFILE</span>
      <h1>BuildTrack profile</h1>
      <p className="public-profile-description">Contact details shared by this BuildTrack account.</p>
      <PublicProfileLoadResult state={publicState} />
      <Link className="public-profile-home" to="/">Vanya BuildTrack</Link>
    </div>
  </main>;
}
