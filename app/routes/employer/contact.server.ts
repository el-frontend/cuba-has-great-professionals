import { data, redirect } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import type { OrganizationMembership } from "../../../workers/modules/companies/organizations";
import type { Vacancy } from "../../../workers/modules/companies/vacancies";
import type { SearchProfile } from "../../../workers/modules/profiles/model";
import type { ThreadSummary, Message } from "../../../workers/modules/contact/threads";
import { employerApi, employerError, employerForm, employerSession, formValue, organizationApiPath, privateHeaders } from "./shared.server";

function contactPaths(orgId: string | undefined) {
  return orgId
    ? { path: `/organizaciones/${orgId}/contactos`, api: `${organizationApiPath(orgId)}/contactos` }
    : { path: "/perfil/contactos", api: "/talento/contactos" };
}

export async function loadContacts(args: LoaderFunctionArgs, orgId?: string) {
  await employerSession(args);
  const paths = contactPaths(orgId);
  const threadId = args.params.threadId;
  const orgPath = orgId && organizationApiPath(orgId);

  try {
    const org = orgPath ? await employerApi<{ organization: OrganizationMembership }>(args, orgPath) : null;
    if (org && org.organization.status === "pending")
      return redirect(`/organizaciones/${orgId}`, { headers: privateHeaders });

    const { threads } = await employerApi<{ threads: ThreadSummary[] }>(args, paths.api);
    const selected = threadId
      ? await employerApi<{ thread: ThreadSummary; messages: Message[] }>(args, `${paths.api}/${encodeURIComponent(threadId)}`)
      : null;
    const profileId = new URL(args.request.url).searchParams.get("perfil");
    let toContact: SearchProfile | null = null;
    let vacancies: Vacancy[] = [];
    if (!selected && !threadId && orgPath && org?.organization.status === "verified" && profileId) {
      const existing = threads.find((thread) => thread.profileId === profileId);
      if (existing) return redirect(`${paths.path}/${existing.id}`, { headers: privateHeaders });
      const [talent, jobs] = await Promise.all([
        employerApi<{ profile: SearchProfile }>(args, `${orgPath}/talento/${encodeURIComponent(profileId)}`),
        employerApi<{ items: Vacancy[] }>(args, `${orgPath}/vacantes`),
      ]);
      toContact = talent.profile;
      vacancies = jobs.items.filter((item) => item.status === "active");
    }
    return data({ organization: org?.organization ?? null, threads, selected, toContact, vacancies,
      path: paths.path, requestId: crypto.randomUUID() }, { headers: privateHeaders });
  } catch (error) {
    throw employerError(error);
  }
}

export async function submitContact(args: ActionFunctionArgs, orgId?: string) {
  const form = await employerForm(args);
  await employerSession(args);
  const { path, api } = contactPaths(orgId);
  const threadId = args.params.threadId;
  const body = formValue(form, "body");
  const requestId = formValue(form, "requestId");

  try {
    if (form.get("intent") === "start" && orgId && !threadId) {
      const vacancyId = formValue(form, "vacancyId");
      const { thread } = await employerApi<{ thread: ThreadSummary }>(args, api, "POST", {
        profileId: formValue(form, "profileId"), ...(vacancyId ? { vacancyId } : {}), body, requestId,
      });
      return redirect(`${path}/${thread.id}`, { headers: privateHeaders });
    }
    if (threadId) {
      const threadPath = `${api}/${encodeURIComponent(threadId)}`;
      switch (form.get("intent")) {
        case "reply":
          await employerApi(args, `${threadPath}/respuestas`, "POST", { body, requestId });
          return redirect(`${path}/${threadId}`, { headers: privateHeaders });
        case "close":
          if (orgId) break;
          await employerApi(args, `${threadPath}/cerrar`, "POST");
          return redirect(`${path}/${threadId}`, { headers: privateHeaders });
        case "report":
          if (orgId) break;
          await employerApi(args, `${threadPath}/reportar`, "POST", { reason: formValue(form, "reason") });
          return redirect(`${path}/${threadId}`, { headers: privateHeaders });
      }
    }
    return data({ message: "Elige una acción válida.", field: undefined }, { status: 400, headers: privateHeaders });
  } catch (error) {
    return employerError(error);
  }
}
