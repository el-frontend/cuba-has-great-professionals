import type { Route } from "./+types/contact-professional";
import { loadContacts, submitContact } from "./contact.server";
import { ContactWorkspace } from "./contact-ui";
import { privateHeaders } from "./shared.server";

export function loader(args: Route.LoaderArgs) { return loadContacts(args); }
export function action(args: Route.ActionArgs) { return submitContact(args); }
export function headers() { return privateHeaders; }
export { EmployerErrorPage as ErrorBoundary } from "./ui";

export default function ProfessionalContacts(props: Route.ComponentProps) {
  return <ContactWorkspace {...props.loaderData} message={props.actionData?.message} />;
}
