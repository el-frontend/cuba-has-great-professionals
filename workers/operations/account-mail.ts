import { html } from "hono/html";

const copy = {
  "verify-email": {
    subject: "Verifica tu correo en ElFrontend Talento",
    preview: "Confirma tu dirección para activar tu cuenta.",
    heading: "Confirma tu correo",
    intro: "Gracias por crear tu cuenta en ElFrontend Talento. Confirma tu dirección de correo para activarla.",
    action: "Confirmar mi correo",
    note: "Si no creaste esta cuenta, puedes ignorar este correo.",
  },
  "reset-password": {
    subject: "Restablece tu contraseña en ElFrontend Talento",
    preview: "Usa este enlace para elegir una nueva contraseña.",
    heading: "Restablece tu contraseña",
    intro: "Recibimos una solicitud para cambiar la contraseña de tu cuenta en ElFrontend Talento.",
    action: "Cambiar mi contraseña",
    note: "Si no solicitaste el cambio, puedes ignorar este correo y tu contraseña seguirá siendo la misma.",
  },
} as const;

export function renderAccountMail(template: keyof typeof copy, url: string) {
  const { subject, preview, heading, intro, action, note } = copy[template];
  const expiration = "El enlace caduca en una hora.";
  const markup = html`<!doctype html>
<html lang="es" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#f9f7ef;">
  <div lang="es" dir="ltr" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${preview}</div>
  <table lang="es" dir="ltr" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f9f7ef">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
          style="max-width:560px;border:1px solid #d4d7ca;border-top:4px solid #235442;">
          <tr>
            <td align="left" bgcolor="#fffef8" style="padding:28px 24px;color:#192d25;font-family:Arial,sans-serif;">
              <p style="margin:0 0 24px;color:#235442;font-size:16px;font-weight:bold;">ElFrontend Talento</p>
              <h1 style="margin:0 0 12px;color:#192d25;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.2;font-weight:normal;">${heading}</h1>
              <p style="margin:0 0 20px;font-size:16px;line-height:1.6;">${intro}</p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td bgcolor="#235442" style="border-radius:5px;mso-padding-alt:12px 20px;">
                    <a href="${url}" style="display:inline-block;padding:12px 20px;color:#ffffff;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none;mso-padding-alt:0;">${action}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:16px 0 0;color:#4e5e53;font-size:16px;line-height:1.5;">${expiration}</p>
            </td>
          </tr>
          <tr>
            <td align="left" bgcolor="#e4eadf" style="padding:16px 24px;color:#192d25;font-family:Arial,sans-serif;font-size:15px;line-height:1.5;">${note}</td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    text: `${intro}\n\n${url}\n\n${expiration}\n\n${note}`,
    html: markup.toString(),
  };
}
