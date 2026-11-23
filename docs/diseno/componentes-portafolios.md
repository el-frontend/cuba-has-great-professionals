# Portafolios de ElFrontend Talento

Abre [la vista interactiva](ver-portafolios-detalle.html) para revisar la búsqueda y el catálogo en escritorio y móvil. La vista utiliza datos ficticios y el contacto se simula en el navegador.

## Biblioteca

Los componentes de interfaz viven en [`app/components/ui`](../../app/components/ui/index.ts). Importa [la hoja de tema](../../app/components/ui/theme.css) una vez y aplica la clase `talento-ui` al contenedor. La ficha y los menús conservan el tema cuando se abren en un portal de React. La [tarjeta de portafolio](../../app/components/portafolios/profile-card.tsx) recibe el proyecto, la contribución, la portada y las acciones del perfil como propiedades.

| Componente | Diseño y estados |
| --- | --- |
| Selector | Etiqueta visible, opción elegida con marca, foco con teclado, opciones deshabilitadas, ayuda y error. Menú adaptable al espacio disponible. |
| Búsqueda con sugerencias | Entrada de texto libre, sugerencias filtradas y mensaje cuando no coinciden. |
| Campo de mensaje | Etiqueta, ayuda, error asociado al campo y área redimensionable. |
| Botón y filtro aplicado | Acciones principales y secundarias, botones de icono con nombre accesible, guardado y eliminación de filtros. |
| Etiqueta, aviso y estado vacío | Tecnología, disponibilidad, confirmación, error y sugerencia para continuar. |
| Panel de perfil | Ficha y formulario de contacto en un panel lateral, con cierre por teclado y retorno del foco. |
| Tarjeta de portafolio | Portada, contribución, autoría, tecnologías y accesos a guardar o abrir el perfil. |

Los selectores, las sugerencias y el panel usan primitivas de Base UI, igual que la variante Base UI de shadcn/ui. La tipografía, los colores, el espaciado, los iconos y los estados se definen en CSS de ElFrontend. [Select](https://ui.shadcn.com/docs/components/base/select) · [Combobox](https://ui.shadcn.com/docs/components/base/combobox) · [Sheet](https://ui.shadcn.com/docs/components/base/sheet)

Genera nuevamente la vista con `node docs/diseno/generar-portafolios.mjs` después de cambiar el diseño. El archivo HTML se puede abrir directamente.

## Integración en la aplicación

En **Mi cuenta → Mis organizaciones**, una empresa verificada puede abrir **Portafolios**, gestionar vacantes y consultar sus conversaciones. La galería usa la tarjeta y el panel aprobados con perfiles publicados. La ruta conserva los filtros y la ficha seleccionada en la URL y permite enviar el formulario con controles nativos durante el renderizado inicial.

El formulario de contacto pide un mensaje y admite asociar una vacante activa. La persona recibe la conversación en **Mi perfil profesional → Conversaciones**. Puede responder, cerrar el hilo o reportarlo desde allí.
