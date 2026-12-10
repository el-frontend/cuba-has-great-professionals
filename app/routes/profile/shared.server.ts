import { data, redirect, type LoaderFunctionArgs, type ActionFunctionArgs } from "react-router";
import { isOperator, readActor } from "../../../workers/auth/actor.ts";
import { isTrustedAuthOrigin } from "../../../workers/auth/auth.ts";
import { invalid, ProfileError } from "../../../workers/modules/profiles/model.ts";
import { readUrlEncodedForm } from "../../form-data.server";
import { cloudflareContext } from "../../worker-context.server";

export const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "strict-origin" };
export async function profileContext(
  { context, request }: LoaderFunctionArgs | ActionFunctionArgs,
  operator = false,
) {
  const { env } = context.get(cloudflareContext);
  const actor = await readActor(env, request.headers);
  if (!actor) throw redirect("/cuenta", { headers: privateHeaders });
  if (operator && !(await isOperator(env, actor)))
    throw data("Se requiere acceso de operador.", { status: 403, headers: privateHeaders });
  if (request.method !== "GET" && !isTrustedAuthOrigin(env, request))
    throw data("Solicitud de origen desconocido.", { status: 403, headers: privateHeaders });
  return { env, actor };
}

export async function profileForm(request: Request) {
  const form = await readUrlEncodedForm(request);
  if (!form) throw invalid("Revisa los datos del formulario.");
  return form;
}

export function formError(error: unknown) {
  return data(
    {
      message:
        error instanceof ProfileError
          ? error.message
          : "No pudimos completar la operación. Inténtalo de nuevo.",
    },
    { status: error instanceof ProfileError ? error.status : 503, headers: privateHeaders },
  );
}
