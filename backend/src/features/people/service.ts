import { activities, attendance, createClientCredential, createEmployeeCredential, deleteClientCredential, deleteEmployeeCredential, expenseAllocations, expenses, feedback, getProjectEngineers, getProjectManagers, materialAllocations, materialRequests, materialUsageLogs, materials, nextId, people, projects, quotations, readText, siteVisits, updatePersonCredentialEmail } from "../../data/store";
import { failure, result } from "../shared";
import * as yup from "yup";
import { commonRecordFields, validateWithYup } from "../../security/validation";

const personCreateSchema = yup.object({
  ...commonRecordFields,
  name: yup.string().trim().min(1).max(100).required(),
  email: yup.string().trim().lowercase().email().max(254).required(),
  project: yup.string().trim().optional(),
  password: yup.string().required().min(8).max(256),
  phone: yup.string().trim().required(),
  role: yup.string().oneOf(["Client", "Site Engineer", "Project Manager"]).required()
}).required();

const personUpdateSchema = yup.object({
  ...commonRecordFields,
  name: yup.string().trim().min(1).max(100).required(),
  email: yup.string().trim().lowercase().email().max(254).required(),
  phone: yup.string().trim().optional(),
  project: yup.string().trim().optional()
}).required();

export const listPeople = () => people;

function normalizePhone(value: unknown) {
  if (typeof value !== "string") return null;
  let digits = value.trim().replace(/[\s().-]/g, "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (!/^\d{10}$/.test(digits)) return null;
  return `+91${digits}`;
}

export function createPerson(body: any) {
  const validation = validateWithYup<{ name: string; email: string; project?: string; password: string; phone: string; role: "Client" | "Site Engineer" | "Project Manager" }>(personCreateSchema, body);
  if (validation.error) return failure(400, validation.error);
  const input = validation.value!;
  const name = input.name;
  const email = input.email.toLowerCase();
  const project = input.project;
  const password = input.password;
  const phone = normalizePhone(input.phone);
  const role = input.role;
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    (role !== "Client" && role !== "Site Engineer" && role !== "Project Manager") ||
    (role === "Client" && !project) ||
    !password || password.length < 8 || !phone) {
    return failure(400, "Enter valid name, email, and a 10-digit India mobile number, assign clients to a project, and provide a password of at least 8 characters.");
  }
  if (role === "Client" && !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project to assign to this account.");
  }
  if (people.some((person) => person.role === role && person.name.toLowerCase() === name.toLowerCase())) {
    return failure(409, "A person with this name already exists for this role.");
  }
  if (people.some((person) => person.email.toLowerCase() === email.toLowerCase())) {
    return failure(409, "A person with this email already exists.");
  }
  const person = { id: nextId("person"), name, email, role, project: project ?? "No assigned sites", phone, phoneVerified: false };
  if (role === "Client") {
    const assignedProject = projects.find((item) => item.name === project);
    if (assignedProject) assignedProject.client = name;
  }
  people.unshift(person);
  if (role === "Site Engineer" || role === "Project Manager") createEmployeeCredential(email.toLowerCase(), password);
  else createClientCredential(email.toLowerCase(), password);
  return result({ record: person }, 201);
}

export function updatePerson(id: string, body: any) {
  const person = people.find((item) => item.id === id);
  if (!person) return failure(404, "Person not found.");
  const validation = validateWithYup<{ name: string; email: string; phone?: string; project?: string }>(personUpdateSchema, body);
  if (validation.error) return failure(400, validation.error);
  const input = validation.value!;
  const name = input.name;
  const email = input.email.toLowerCase();
  const phoneInput = input.phone?.trim() ?? "";
  const phone = phoneInput ? normalizePhone(phoneInput) : person.phone;
  const projectProvided = typeof input.project === "string";
  const nextProject = projectProvided ? input.project : person.project;
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return failure(400, "Enter a valid name and email address.");
  }
  if (person.role === "Client" && projectProvided && nextProject !== "No assigned sites" &&
    (!nextProject || !projects.some((item) => item.name === nextProject))) {
    return failure(400, "Select an existing project or clear the client's project assignment.");
  }
  if (phoneInput && !phone) {
    return failure(400, "Enter a valid 10-digit India mobile number.");
  }
  if (people.some((item) => item.id !== id && item.email.toLowerCase() === email.toLowerCase())) {
    return failure(409, "A person with this email already exists.");
  }
  if (people.some((item) => item.id !== id && item.role === person.role && item.name.toLowerCase() === name.toLowerCase())) {
    return failure(409, "A person with this name already exists for this role.");
  }

  const previousName = person.name;
  const previousProject = person.project;
  const previousEmail = person.email.toLowerCase();
  const normalizedEmail = email.toLowerCase();
  person.name = name;
  person.email = email;
  if (typeof phone === "string") {
    if (person.phone !== phone) person.phoneVerified = false;
    person.phone = phone;
  }
  updatePersonCredentialEmail(person.role, previousEmail, normalizedEmail);

  if (person.role === "Client") {
    projects.forEach((project) => { if (project.client === previousName) project.client = name; });
    quotations.forEach((quotation) => { if (quotation.client === previousName) quotation.client = name; });
    feedback.forEach((item) => { if (item.client === previousName) item.client = name; });
    if (projectProvided && nextProject) {
      if (previousProject !== nextProject) {
        projects.forEach((project) => {
          if (project.name === previousProject && project.client === name) project.client = "Unassigned";
        });
      }
      person.project = nextProject;
      if (nextProject !== "No assigned sites") {
        const assignedProject = projects.find((project) => project.name === nextProject);
        if (assignedProject) assignedProject.client = name;
      }
    }
  } else if (person.role === "Project Manager") {
    projects.forEach((project) => {
      const managers = getProjectManagers(project);
      if (managers.some((manager) => manager.toLowerCase() === previousName.toLowerCase())) {
        const renamedManagers = managers.map((manager) => manager.toLowerCase() === previousName.toLowerCase() ? name : manager);
        project.projectManagers = renamedManagers;
        project.projectManager = renamedManagers[0] ?? "Unassigned";
      }
    });
    if (projectProvided && nextProject) {
      if (previousProject !== nextProject) {
        const previousAssignment = projects.find((project) => project.name === previousProject);
        if (previousAssignment) {
          const managers = getProjectManagers(previousAssignment).filter((manager) => manager.toLowerCase() !== name.toLowerCase());
          previousAssignment.projectManagers = managers;
          previousAssignment.projectManager = managers[0] ?? "Unassigned";
        }
      }
      person.project = nextProject;
      const assignedProject = projects.find((project) => project.name === nextProject);
      if (assignedProject) {
        const managers = getProjectManagers(assignedProject);
        if (!managers.some((manager) => manager.toLowerCase() === name.toLowerCase())) managers.push(name);
        assignedProject.projectManagers = managers;
        assignedProject.projectManager = managers[0] ?? "Unassigned";
      }
    }
    expenseAllocations.forEach((allocation) => {
      if (allocation.assigneeRole === "Project Manager" && allocation.engineer.toLowerCase() === previousName.toLowerCase()) {
        allocation.engineer = name;
      }
    });
  } else {
    projects.forEach((project) => {
      const engineers = getProjectEngineers(project);
      if (engineers.some((engineer) => engineer.toLowerCase() === previousName.toLowerCase())) {
        const renamedEngineers = engineers.map((engineer) => engineer.toLowerCase() === previousName.toLowerCase() ? name : engineer);
        project.engineers = renamedEngineers;
        project.engineer = renamedEngineers[0] ?? "Unassigned";
      }
    });
    siteVisits.forEach((visit) => { if (visit.engineer === previousName) visit.engineer = name; });
    activities.forEach((activity) => { if (activity.actor === previousName) activity.actor = name; });
    expenses.forEach((expense) => { if (expense.submittedBy === previousName) expense.submittedBy = name; });
    attendance.forEach((record) => { if (record.engineer === previousName) record.engineer = name; });
    materials.forEach((material) => { if (material.submittedBy === previousName) material.submittedBy = name; });
    materialAllocations.forEach((allocation) => { if (allocation.engineer === previousName) allocation.engineer = name; });
    materialUsageLogs.forEach((log) => { if (log.engineer === previousName) log.engineer = name; });
    materialRequests.forEach((request) => { if (request.requestedBy === previousName) request.requestedBy = name; });
  }
  return result({ record: person });
}

export function deletePerson(id: string) {
  const index = people.findIndex((person) => person.id === id);
  if (index < 0) return failure(404, "Person not found.");
  const [record] = people.splice(index, 1);
  if (record.role === "Site Engineer" || record.role === "Project Manager") {
    deleteEmployeeCredential(record.email.toLowerCase());
  } else deleteClientCredential(record.email.toLowerCase());
  return result({ record });
}
