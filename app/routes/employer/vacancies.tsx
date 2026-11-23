import { data, Form, redirect } from "react-router";
import { Badge, EmptyState, Notice, TextAreaField, TextField } from "../../components/ui";
import type { OrganizationMembership } from "../../../workers/modules/companies/organizations";
import type { Vacancy } from "../../../workers/modules/companies/vacancies";
import type { Route } from "./+types/vacancies";
import { employerApi, employerError, employerForm, employerSession, formValue, organizationApiPath, privateHeaders } from "./shared.server";
import { ActionLink, EmployerNav, EmployerSection, FormSelect, levelOptions, languageOptions, modalityOptions, SubmitButton } from "./ui";

export async function loader(args: Route.LoaderArgs) {
  await employerSession(args);
  const path = organizationApiPath(args.params.orgId);
  try {
    const { organization } = await employerApi<{ organization: OrganizationMembership }>(args, path);
    if (organization.status !== "verified") return redirect(`/organizaciones/${organization.id}`, { headers: privateHeaders });
    const { items } = await employerApi<{ items: Vacancy[] }>(args, `${path}/vacantes`);
    const selectedId = new URL(args.request.url).searchParams.get("editar");
    const selected = items.find((vacancy) => vacancy.id === selectedId) ?? null;
    return data({ organization, items, selected }, { headers: privateHeaders });
  } catch (error) {
    throw employerError(error);
  }
}

function nullableNumber(form: FormData, name: string) {
  const value = formValue(form, name);
  if (!value) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : value;
}

const lines = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

export async function action(args: Route.ActionArgs) {
  const form = await employerForm(args);
  await employerSession(args);
  const base = `${organizationApiPath(args.params.orgId)}/vacantes`;
  const vacancyId = formValue(form, "vacancyId");
  const status = form.get("intent");

  if (status !== "draft" && status !== "active")
    return data({ message: "Elige una acción válida.", field: undefined }, { status: 400, headers: privateHeaders });

  const input = {
    title: formValue(form, "title"),
    level: formValue(form, "level") || null,
    responsibilities: formValue(form, "responsibilities"),
    required: lines(formValue(form, "required")),
    preferred: lines(formValue(form, "preferred")),
    language: formValue(form, "language") || null,
    overlapHours: nullableNumber(form, "overlapHours"),
    budgetMinMinor: nullableNumber(form, "budgetMinMinor"),
    budgetMaxMinor: nullableNumber(form, "budgetMaxMinor"),
    currency: formValue(form, "currency") || null,
    modality: formValue(form, "modality") || null,
    visaDestination: formValue(form, "visaDestination") || null,
    status,
  };
  try {
    const { vacancy } = vacancyId
      ? await employerApi<{ vacancy: Vacancy }>(args, `${base}/${encodeURIComponent(vacancyId)}`, "PATCH", {
        ...input, revision: Number(formValue(form, "revision")),
      })
      : await employerApi<{ vacancy: Vacancy }>(args, base, "POST", input);
    return redirect(`/organizaciones/${args.params.orgId}/vacantes?editar=${vacancy.id}`, { headers: privateHeaders });
  } catch (error) {
    return employerError(error);
  }
}

export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

export default function Vacancies({ loaderData, actionData }: Route.ComponentProps) {
  const { organization, selected, items } = loaderData;
  const formPath = `/organizaciones/${organization.id}/vacantes${selected ? `?editar=${selected.id}` : ""}`;
  const base = `/organizaciones/${organization.id}/vacantes`;
  const errorFor = (name: string) => actionData?.field === name ? actionData.message : undefined;
  const languages = selected?.language && !languageOptions.some((item) => item.value === selected.language)
    ? [...languageOptions, { value: selected.language, label: selected.language }] : languageOptions;

  return (
    <EmployerSection title="Vacantes" intro="Guarda un borrador y activa la vacante cuando sus requisitos estén completos."
      header={<EmployerNav orgId={organization.id} name={organization.name} />}>
      <div className="employer-grid">
        <section className="employer-panel">
          <div className="employer-between"><h2>Tus vacantes</h2><ActionLink to={base}>Nueva vacante</ActionLink></div>
          {items.length ? (
            <ul className="employer-list">
              {items.map((vacancy) => <li className="employer-between" key={vacancy.id}>
                <ActionLink variant="quiet" to={`${base}?editar=${vacancy.id}`} aria-current={selected?.id === vacancy.id ? "page" : undefined}>
                  {vacancy.title || "Vacante sin título"}
                </ActionLink>
                <Badge tone={vacancy.status === "active" ? "success" : "muted"}>{vacancy.status === "active" ? "Activa" : "Borrador"}</Badge>
              </li>)}
            </ul>
          ) : <EmptyState title="Todavía no tienes vacantes" description="Completa los datos del puesto para empezar." />}
        </section>
        <section className="employer-panel">
          <div className="employer-between"><h2 id="vacancy-editor">{selected ? "Editar vacante" : "Nueva vacante"}</h2>
            {selected?.status === "active" && <ActionLink to={`/organizaciones/${organization.id}/evaluaciones?nueva=1&vacante=${selected.id}`}>Solicitar evaluación</ActionLink>}
          </div>
          {actionData?.message && <Notice tone="error">{actionData.message}</Notice>}
          <Form key={`${selected?.id}:${selected?.revision}`} method="post" action={formPath} aria-labelledby="vacancy-editor" className="employer-form">
            {selected && <>
              <input type="hidden" name="vacancyId" value={selected.id} />
              <input type="hidden" name="revision" value={selected.revision} />
            </>}
            <TextField label="Título del puesto" name="title" maxLength={120} defaultValue={selected?.title} error={errorFor("title")} />
            <TextAreaField label="Responsabilidades" name="responsibilities" maxLength={4000} defaultValue={selected?.responsibilities} error={errorFor("responsibilities")} />
            <div className="employer-form-grid">
              <FormSelect label="Nivel" name="level" options={levelOptions} initialValue={selected?.level ?? ""} error={errorFor("level")} />
              <FormSelect label="Idioma" name="language" options={languages} initialValue={selected?.language ?? ""} error={errorFor("language")} />
            </div>
            <TextAreaField label="Requisitos obligatorios" name="required" description="Escribe uno por línea." maxLength={10400} defaultValue={selected?.required.join("\n")} error={errorFor("required")} />
            <TextAreaField label="Requisitos deseables" name="preferred" description="Escribe uno por línea." maxLength={10400} defaultValue={selected?.preferred.join("\n")} error={errorFor("preferred")} />
            <div className="employer-form-grid">
              <FormSelect label="Modalidad" name="modality" options={modalityOptions} initialValue={selected?.modality ?? ""} error={errorFor("modality")} />
              <TextField label="Destino de patrocinio" name="visaDestination" description="Código de dos letras, por ejemplo ES." maxLength={2} defaultValue={selected?.visaDestination ?? ""} error={errorFor("visaDestination")} />
              <TextField label="Horas de solapamiento" name="overlapHours" type="number" min={0} max={24} step="any" defaultValue={selected?.overlapHours ?? ""} error={errorFor("overlapHours")} />
              <TextField label="Moneda" name="currency" description="Código de tres letras, por ejemplo EUR." maxLength={3} defaultValue={selected?.currency ?? ""} error={errorFor("currency")} />
              <TextField label="Presupuesto mínimo" name="budgetMinMinor" description="En unidades monetarias menores. Por ejemplo, 1000 representa 10,00 EUR." type="number" min={0} step={1} defaultValue={selected?.budgetMinMinor ?? ""} error={errorFor("budgetMinMinor")} />
              <TextField label="Presupuesto máximo" name="budgetMaxMinor" type="number" min={0} step={1} defaultValue={selected?.budgetMaxMinor ?? ""} error={errorFor("budgetMaxMinor")} />
            </div>
            <div className="te-tag-row">
              <SubmitButton variant="secondary" name="intent" value="draft">Guardar borrador</SubmitButton>
              <SubmitButton name="intent" value="active">{selected?.status === "active" ? "Guardar activa" : "Activar vacante"}</SubmitButton>
            </div>
          </Form>
        </section>
      </div>
    </EmployerSection>
  );
}
