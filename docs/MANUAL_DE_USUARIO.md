# Manual Completo de Uso y Operación — Michiestudio IA Animacion (MVP v1.0)

> **Propósito:** Guía operativa oficial para productores, directores creativos, guionistas, diseñadores de personajes, animadores 3D, editores y revisores de calidad que operan **Michiestudio IA Animacion**.  
> **Caso práctico de referencia:** Producción completa del episodio piloto **"El Michinoticiero — Ep. #1: El Gran Apagón de Croquetas"**.

---

## Tabla de Contenidos

1. [Introducción y Arquitectura del Flujo de Trabajo](#1-introducción-y-arquitectura-del-flujo-de-trabajo)
2. [Roles, Permisos (RBAC) y Seguridad](#2-roles-permisos-rbac-y-seguridad)
3. [Guía Paso a Paso de Producción (Flujo Operativo)](#3-guía-paso-a-paso-de-producción-flujo-operativo)
   - [Paso 1: Primer ingreso y Onboarding](#paso-1-primer-ingreso-y-onboarding)
   - [Paso 2: Creación de Proyectos y Episodios](#paso-2-creación-de-proyectos-y-episodios)
   - [Paso 3: Guion Versionado y Aprobación](#paso-3-guion-versionado-y-aprobación)
   - [Paso 4: Personajes y Biblioteca de Activos (`studio-assets`)](#paso-4-personajes-y-biblioteca-de-activos-studio-assets)
   - [Paso 5: Desglose de Escenas, Tomas y Vinculación de Activos](#paso-5-desglose-de-escenas-tomas-y-vinculación-de-activos)
   - [Paso 6: Generación IA, Plantillas y Manejo de Reintentos](#paso-6-generación-ia-plantillas-y-manejo-de-reintentos)
   - [Paso 7: Bandeja de Revisión, Estación Multimedia y Puertas de Calidad](#paso-7-bandeja-de-revisión-estación-multimedia-y-puertas-de-calidad)
   - [Paso 8: Mesa de Ensamble, Exportación y Paquete de Trazabilidad](#paso-8-mesa-de-ensamble-exportación-y-paquete-de-trazabilidad)
   - [Paso 9: Dashboard Operativo y Lectura de KPIs](#paso-9-dashboard-operativo-y-lectura-de-kpis)
4. [Solución de Problemas Frecuentes (FAQ / Troubleshooting)](#4-solución-de-problemas-frecuentes-faq--troubleshooting)
5. [Glosario Rápido del Estudio](#5-glosario-rápido-del-estudio)

---

## 1. Introducción y Arquitectura del Flujo de Trabajo

**Michiestudio IA Animacion** es una plataforma de producción audiovisual asistida por inteligencia artificial diseñada para operar con **gobierno de versiones, control de derechos, revisión humana obligatoria y trazabilidad completa de principio a fin**. A diferencia de herramientas aisladas de generación, cada escena, activo, prompt, costo y decisión de aprobación queda enlazado en un hilo auditable.

### Ciclo de Producción End-to-End

```text
Workspace (Estudio)
  └─▶ Proyecto (/dashboard/projects)
        └─▶ Episodio y Brief Creativo (/dashboard/projects/[projectId]/episodes)
              ├─▶ Guion Versionado (v1 → v2 → APPROVED)
              ├─▶ Personajes y Biblioteca de Activos con Licencia (/dashboard/projects/[projectId]/assets)
              └─▶ Desglose de Escenas, Tomas y Activos Fijados (scene_asset_links)
                    └─▶ Generación IA Asíncrona y Cola de Producción (/dashboard/projects/[projectId]/production)
                          └─▶ Revisión QA y Selección de Salida Oficial (/dashboard/projects/[projectId]/review)
                                └─▶ Puertas de Calidad (4/4 en verde → Episodio APPROVED)
                                      └─▶ Ensamble y Exportación Master + Bundle JSON (/dashboard/projects/[projectId]/export)
                                            └─▶ Analítica Operativa y Auditoría (/dashboard)
```

### Mapa de Navegación del Menú Lateral (Sidebar)

En la barra lateral izquierda siempre tendrás acceso a:
- **Workspace activo:** selector multi-estudio + enlace **+ Nuevo** (`/onboarding?new=1`) e indicador de tu **Rol** actual.
- **Estudio:**
  - **Resumen** (`/dashboard`) — Centro de Control Operativo y KPIs.
  - **Proyectos** (`/dashboard/projects`) — Catálogo de producciones.
- **Pipeline Completo** (con selector rápido del proyecto activo):
  - **Episodios** (`/dashboard/episodes` o `/dashboard/projects/[projectId]/episodes`)
  - **Activos** (`/dashboard/assets` o `/dashboard/projects/[projectId]/assets`)
  - **Producción** (`/dashboard/production` o `/dashboard/projects/[projectId]/production`)
  - **Revisión** (`/dashboard/review` o `/dashboard/projects/[projectId]/review`)
  - **Exportación** (`/dashboard/export` o `/dashboard/projects/[projectId]/export`)
- **Seguimiento:**
  - **Reporte del piloto** (`/dashboard/pilot`) — métricas Go / Revisar / No-Go por episodio y por escena.
  - **Auditoría** (`/dashboard/admin/audit`, solo Producer Admin y Creative Director) — quién hizo qué y cuándo, con filtros y CSV.
- **Buscador** (cabecera) — busca proyectos, episodios, escenas y activos del workspace (`/dashboard/search`).

---

## 2. Roles, Permisos (RBAC) y Seguridad

El acceso dentro de cada workspace se gobierna mediante **7 roles oficiales** definidos en `lib/auth/roles.ts` y validados tanto en la interfaz como en Server Actions y políticas **Row Level Security (RLS)** de PostgreSQL.

### Matriz de Permisos por Rol

| Capacidad / Acción | `PRODUCER_ADMIN` | `CREATIVE_DIRECTOR` | `WRITER` | `CHARACTER_DESIGNER` | `ANIMATOR_3D` | `EDITOR` | `QA_REVIEWER` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Crear / cambiar estado de Proyectos** | ✅ | 👁️ | 👁️ | 👁️ | 👁️ | 👁️ | 👁️ |
| **Crear / editar Episodios y Brief** | ✅ | ✅ | ✅ | 👁️ | 👁️ | 👁️ | 👁️ |
| **Redactar Guiones y crear versiones (`v+1`)** | ✅ | ✅ | ✅ | 👁️ | 👁️ | 👁️ | 👁️ |
| **Aprobar Guiones y Activos (FR-011)** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Crear Personajes y subir Activos / `v+1`** | ✅ | ✅ | 👁️ | ✅ | ✅ | ✅ | 👁️ |
| **Editar Escenas, Tomas y Vincular Activos** | ✅ | ✅ | ✅ | 👁️ | ✅ | ✅ | 👁️ |
| **Lanzar Generaciones IA, Reintentos y Plantillas** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Comentar en Revisión QA (`COMMENTED`)** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Aprobar Escenas / Solicitar Cambios / Resolver Defectos** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ |
| **Aprobar Episodios (`APPROVED`) y Masters (`EXPORTED`)** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Ensamblar y generar Paquetes de Exportación** | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |

> **Nota sobre roles:** `👁️` indica acceso de lectura dentro de su workspace activo. Un `EDITOR` puede ensamblar exportaciones en estado `VALIDATING`, mientras que `PRODUCER_ADMIN` o `CREATIVE_DIRECTOR` aprueban el master final (`APPROVED`) y marcan el episodio como `EXPORTED`.

### Seguridad, Almacenamiento Privado y Auditoría Inmutable

- **Aislamiento multi-tenant (RLS):** Ningún miembro puede consultar ni modificar registros o archivos pertenecientes a un workspace donde no tenga membresía `ACTIVE`.
- **Bucket privado `studio-assets`:** Todos los archivos de referencia (PNG, JPEG, WEBP, WAV, MP3), salidas generadas por IA y paquetes de exportación (JSON, SVG) se almacenan en el bucket privado `studio-assets` bajo el prefijo `{workspace_id}/...`. La plataforma genera **URLs firmadas temporales** (válidas por 1 hora) únicamente para usuarios autenticados del workspace.
- **Claves de IA protegidas:** Las variables de proveedores (como `GEMINI_API_KEY`) viven exclusivamente en el servidor y jamás se exponen al navegador.
- **Bitácora inmutable (`audit_logs`):** Todas las operaciones críticas (`WORKSPACE_CREATED`, `PROJECT_CREATED`, `EPISODE_CREATED`, `SCRIPT_APPROVED`, `ASSET_APPROVED`, `GENERATION_STARTED`, `GENERATION_FAILED`, `GENERATION_RETRIED`, `SCENE_APPROVED`, `SCENE_CHANGES_REQUESTED`, `EPISODE_APPROVED`, `EXPORT_COMPLETED`, entre otras) quedan registradas en `audit_logs` en modo solo inserción (sin permisos de edición ni borrado).

---

## 3. Guía Paso a Paso de Producción (Flujo Operativo)

A continuación se detalla el recorrido completo utilizando como ejemplo el episodio piloto de **"El Michinoticiero"**.

---

### Paso 1: Primer ingreso y Onboarding

**Rutas:** `/login` → `/onboarding`

1. Ingresa a `/login`.
   - Si eres usuario nuevo, selecciona la pestaña **Crear cuenta**, ingresa tu correo y contraseña (mínimo 6 caracteres) y pulsa **Registrarme**.
   - Si ya tienes cuenta, permanece en **Iniciar sesión** y pulsa **Entrar al estudio**.
2. Si aún no perteneces a ningún workspace activo, el sistema te redirigirá automáticamente a `/onboarding`.
3. Escribe el nombre de tu estudio en **Nombre del estudio o workspace** (ej. `Michi Animation Studios`) y pulsa **Crear Workspace y continuar**.
   - Automáticamente quedarás registrado como miembro `ACTIVE` con rol `PRODUCER_ADMIN`.
   - En el futuro podrás crear estudios adicionales haciendo clic en **+ Nuevo** en la parte superior del Sidebar (`/onboarding?new=1`).
4. Si alguien ya te invitó a un estudio, en `/onboarding` verás tus **invitaciones pendientes** con el botón **Unirme** (requiere correo confirmado).

#### 1.1 Invitar al equipo y administrar miembros (FR-001, FR-002)

**Rutas:** `/dashboard/admin/members`, `/dashboard/admin/providers`, `/invite/[token]`

Solo `PRODUCER_ADMIN` ve la sección **Administración** del Sidebar.

1. En **Administración → Miembros**, escribe el correo de la persona, elige su **Rol** y la **Vigencia (días)** y pulsa **Crear invitación**.
2. Copia el **Enlace de invitación** (o pulsa **Enviar por correo** para abrir tu cliente de correo) y compártelo. El enlace se muestra una sola vez: la base de datos solo guarda su huella.
3. La persona abre el enlace. Si no tiene sesión, inicia sesión o crea su cuenta **con el mismo correo invitado** y pulsa **Aceptar invitación**.
4. En la tabla de miembros puedes **cambiar el rol**, **Suspender** o **Reactivar** a cada persona, y **Revocar** invitaciones pendientes. El sistema nunca deja el estudio sin al menos un `PRODUCER_ADMIN` activo.
5. En **Reglas de aprobación** puedes activar que, al aprobar una versión de activo, la versión aprobada anterior pase a `OBSOLETE`.
6. **Administración → Proveedores IA** muestra (solo lectura) qué proveedores están configurados en el servidor.

Cada persona puede cambiar su nombre visible en **Mi perfil** (`/dashboard/profile`, desde el pie del Sidebar). Ese nombre aparece en revisiones, auditoría y exportaciones en lugar del identificador interno.

---

### Paso 2: Creación de Proyectos y Episodios

**Rutas:** `/dashboard/projects` → `/dashboard/projects/[projectId]/episodes`

#### 2.1 Crear el Proyecto
1. En el Sidebar, haz clic en **Proyectos** (`/dashboard/projects`).
2. Pulsa **Crear Proyecto** *(solo disponible para `PRODUCER_ADMIN`)*.
3. Completa los campos:
   - **Título del proyecto:** `El Michinoticiero`
   - **Formato:** `Serie 16:9`
   - **Estilo visual:** `3D Estilizado`
4. Haz clic en **Crear proyecto**. El proyecto nace en estado `DRAFT` (Borrador). En **Cambiar estado** solo aparecen las transiciones válidas:
   - Borrador → Activo, o Borrador → Archivado (descartar).
   - Activo ↔ En pausa; Activo o En pausa → Cerrado.
   - Cerrado → Archivado. Un proyecto archivado es de solo lectura.
5. En la fila del proyecto verás accesos directos a **Episodios**, **Activos**, **Producción**, **Revisión**, **Exportar**, **Equipo** y **Calendario**. Haz clic en **Episodios**.
6. Con rol `PRODUCER_ADMIN` también tienes:
   - **Editar**: título, formato, estilo y biblia creativa (logline, mundo, reglas visuales, tono y referencias).
   - **Duplicar**: crea una copia en `DRAFT` con la biblia, las plantillas de prompt, los personajes y la última versión aprobada de cada activo. No copia episodios.
7. **Equipo** (`/dashboard/projects/[projectId]/team`): `PRODUCER_ADMIN` o `CREATIVE_DIRECTOR` asignan miembros del estudio al proyecto con su responsabilidad.
8. **Calendario** (`/dashboard/projects/[projectId]/calendar`): episodios agrupados por semana de su fecha objetivo.

#### 2.2 Crear el Episodio y su Brief Creativo
1. En `/dashboard/projects/[projectId]/episodes`, pulsa **Nuevo Episodio**.
2. Completa los datos de producción:
   - **Número:** `1` (autocompletado con el siguiente disponible)
   - **Título del episodio:** `Piloto: El Gran Apagón de Croquetas`
   - **Duración objetivo (segundos):** `90`
   - **Fecha objetivo de entrega:** selecciona fecha límite.
3. Completa la sección **Brief Creativo (FR-006)**:
   - **Objetivo del episodio:** *Presentar a los conductores felinos del Michinoticiero cubriendo en vivo la misteriosa desaparición de croquetas.*
   - **Audiencia objetivo:** *Jóvenes y adultos amantes de la animación y los gatos (16–35 años).*
   - **Tono y ritmo:** *Sátira noticiosa ágil, tierna y expresiva.*
   - **Restricciones creativas / técnicas:** *Mantener paleta oficial del estudio, sin marcas comerciales reales, apto para todo público.*
4. Pulsa **Crear episodio**. El episodio aparecerá en la tabla en estado `DRAFT`.
5. Haz clic en **Abrir episodio** para entrar al espacio de trabajo del episodio (`/dashboard/projects/[projectId]/episodes/[episodeId]`).

> **Flujo de estados del episodio:** `DRAFT` → `IN_PREP` → `IN_PRODUCTION` → `IN_REVIEW` → `APPROVED` → `EXPORTED`.
> - Se avanza **una etapa a la vez**; se puede regresar a cualquier etapa anterior hasta `IN_REVIEW`. `EXPORTED` es final.
> - Para pasar de `IN_PREP` a `IN_PRODUCTION` el **plan de escenas** debe estar aprobado (ver Paso 5).
> - `APPROVED` exige las **Puertas de Calidad** (Paso 7) y solo lo otorgan `CREATIVE_DIRECTOR` o `PRODUCER_ADMIN`; `EXPORTED` exige una exportación aprobada.
> - Pulsa **Editar episodio** para cambiar número, título, formato, duración, fecha y brief. Con el episodio `APPROVED` o `EXPORTED` el contenido queda bloqueado.

---

### Paso 3: Guion Versionado y Aprobación

**Ruta:** `/dashboard/projects/[projectId]/episodes/[episodeId]` → pestaña **Guion**

1. Dentro del detalle del episodio, verifica que estás en la pestaña **Guion**.
2. Edita **Título de la versión** (ej. `Guion Piloto - Borrador inicial`) y escribe el texto en **Contenido del guion** (verás el contador de palabras y caracteres en tiempo real).
3. Pulsa **Guardar como nueva versión (v1)**. Esto crea la versión `v1` en estado `DRAFT` y la agrega al panel **Historial de Versiones** a la derecha.
4. Para iterar:
   - Puedes ajustar la versión actual con **Guardar borrador v1** (solo mientras esté en `DRAFT` o `IN_REVIEW`), o
   - Pulsar **Guardar como nueva versión (v2)** para conservar `v1` intacta en el historial.
5. Cuando el guion esté listo para revisión, pulsa **Enviar a revisión** (`DRAFT` → `IN_REVIEW`).
6. Con la versión en `IN_REVIEW`:
   - Un `CREATIVE_DIRECTOR` o `PRODUCER_ADMIN` pulsa **Aprobar versión de guion** (`APPROVED`). La versión aprobada anterior pasa a `OBSOLETE`.
   - `PRODUCER_ADMIN`, `CREATIVE_DIRECTOR` o `QA_REVIEWER` pueden pulsar **Pedir cambios** con un comentario obligatorio; la versión vuelve a `DRAFT`.

> **Importante (Inmutabilidad FR-011):** Una vez que una versión de guion alcanza el estado `APPROVED`, queda **bloqueada contra edición y borrado** tanto en la interfaz como en PostgreSQL. Si necesitas cambios posteriores, edita el texto y haz clic en **Guardar como nueva versión (v3)** para crear una nueva rama en `DRAFT` sin alterar la versión aprobada.

---

### Paso 4: Personajes y Biblioteca de Activos (`studio-assets`)

**Rutas:** `/dashboard/projects/[projectId]/assets` → `/dashboard/projects/[projectId]/assets/[assetGroupId]`

#### 4.1 Registrar Fichas de Personajes (FR-009)
1. En el Sidebar haz clic en **Activos** (o desde el episodio en **Activos del proyecto**).
2. Pulsa **Nuevo Personaje** para crear las fichas de consistencia. Ejemplo para *El Michinoticiero*:
   - **Personaje 1:** `Don Bigotes (Conductor Principal)`
     - **Rasgos Bloqueados (`locked_traits`):**
       - *Paleta de color:* `Naranja atigrado, blanco crema, azul marino`
       - *Estilo visual y proporciones:* `3D estilizado, ojos ámbar grandes, bigotes largos`
       - *Vestimenta base:* `Saco azul marino de noticiero, corbata roja con patitas, micrófono de solapa`
       - *Reglas inmutables / No cambiar:* `Siempre conserva gafas redondas doradas y muesca pequeña en la oreja izquierda.`
     - **Configuración de Voz (`voice_config`):**
       - *Tono / Timbre:* `Barítono serio pero cálido` · *Ritmo:* `Ágil, locutor de noticias` · *Acento:* `Español neutro / MX`
   - **Personaje 2:** `Mishi Reportera`
     - *Paleta:* `Gris humo, ojos verdes, amarillo prensa` · *Vestimenta:* `Chaqueta amarilla impermeable y micrófono morado` · *Voz:* `Juvenil, entusiasta y veloz`.
3. Pulsa **Guardar ficha**. Podrás consultar todas las fichas en la pestaña **Fichas de Personajes**.
4. **Ficha versionada (WP-4.2):** cada ficha muestra su versión (`v1`, `v2`...) y su estado (`Borrador` o `Aprobada`).
   - Pulsa **Editar ficha** para cambiar nombre, descripción, rasgos o voz; el cambio crea la versión siguiente en `Borrador`.
   - `PRODUCER_ADMIN` o `CREATIVE_DIRECTOR` pulsan **Aprobar ficha vN** o **Reabrir ficha**.
   - El desplegable **Historial de versiones** conserva cada versión con su fecha; cada cambio queda en la bitácora de auditoría.

#### 4.2 Subir Activos con Procedencia y Licencia Obligatoria (FR-010, FR-013)
1. Pulsa **Subir Activo**.
2. Completa los datos del archivo:
   - **Nombre del activo:** `Set Estudio Michinoticiero (Principal)`
   - **Tipo de activo:** elige `CHARACTER`, `SET`, `PROP`, `AUDIO`, `VOICE_SAMPLE`, `RENDER`, `VIDEO`, `MODEL_3D`, `RIG`, `SUBTITLE` u `OTHER` (para el escenario selecciona `SET`).
   - **Asociar a ficha de personaje (opcional):** si subes un turnaround de personaje o muestra de voz, selecciona a `Don Bigotes` o `Mishi Reportera`.
   - **Archivo:** el formulario muestra los formatos y el tamaño máximo del tipo elegido. Imagen: PNG, JPG, WEBP (25 MB); audio: WAV, MP3, M4A, AAC (100 MB); video: MP4, MOV, WEBM (500 MB); 3D y rigs: GLB, GLTF, FBX, USD (200 MB); subtítulos: SRT, VTT (2 MB). El archivo se sube **directo a Storage** con una barra de progreso, sin pasar por el servidor de la app.
3. Completa el bloque obligatorio **Procedencia, Licencia y Consentimiento (FR-013)**:
   - **Origen del activo:** ej. `Producción original del estudio` (`ORIGINAL_STUDIO`).
   - **Tipo de licencia:** ej. `Propiedad intelectual interna`.
   - **Autor / Proveedor / Fuente:** ej. `Equipo de Arte Interno - Michi Studio`.
   - Marca la casilla obligatoria **Confirmo procedencia y consentimiento**.
   - Si el activo **representa a una persona real** (voz o imagen), marca esa casilla y adjunta el **PDF de consentimiento**, su **alcance** y, si aplica, la **fecha de vigencia**. Sin estos datos el activo no se puede aprobar ni usar en un episodio aprobado.
4. Pulsa **Subir activo v1**. El archivo se guarda en el bucket privado `studio-assets` como `v1 (DRAFT)`.

#### 4.3 Versionado y Aprobación Inmutable (FR-011)
1. En la pestaña **Repositorio de Activos**, haz clic en **Historial, versiones y aprobación** en la tarjeta del activo (`/dashboard/projects/[projectId]/assets/[assetGroupId]`).
2. Revisa la vista previa (imagen, audio, video, modelo glTF en 3D interactivo o texto de subtítulos; FBX/USD y PDF se descargan), la licencia, el estado del consentimiento y el historial lateral.
3. Pulsa **Enviar a revisión** (`IN_REVIEW`). Solo una versión en revisión se puede aprobar:
   - Con rol `CREATIVE_DIRECTOR` o `PRODUCER_ADMIN`, pulsa **Aprobar Activo v1**.
   - Con rol `PRODUCER_ADMIN`, `CREATIVE_DIRECTOR` o `QA_REVIEWER`, pulsa **Pedir cambios** y escribe el comentario; la versión vuelve a `DRAFT`.
4. El activo mostrará la insignia **`Inmutable FR-011`**:
   - Queda prohibido modificar `uri`, `version_number` o `license_info` de `v1`.
   - Para iterar, pulsa **Subir nueva versión (v2)**; esto creará `v2` en `DRAFT` sin tocar `v1`.

---

### Paso 5: Desglose de Escenas, Tomas y Vinculación de Activos

**Ruta:** `/dashboard/projects/[projectId]/episodes/[episodeId]` → pestaña **Desglose de Escenas**

1. Vuelve al episodio piloto y cambia a la pestaña **Desglose de Escenas**.
2. Pulsa **Agregar Escena** y crea las escenas en orden. Ejemplo para *El Michinoticiero*:
   - **Escena #1 (20s):** *INT. Estudio del Michinoticiero - Apertura* (Acción: zoom lento al escritorio; Diálogo: *"¡Buenas noches, Michi-audiencia!"*).
   - **Escena #2 (40s):** *EXT. Callejón de las Croquetas - Enlace en vivo con Mishi Reportera*.
   - **Escena #3 (30s):** *INT. Estudio - Cierre y titular final de Don Bigotes*.
3. Usa los botones de flecha **↑ / ↓** en cada tarjeta para reordenar escenas (`order_index`) y el botón **Editar** para ajustar descripción, acción, diálogo, duración o estado.
4. **Definir Tomas (`Shots`):** en la parte inferior de cada escena, captura el **Tipo de plano** (ej. `Plano general`), **Lente** (ej. `35mm`), **Encuadre** (ej. `Escritorio centrado`), **Seg** y pulsa **+ Toma**.
5. **Vincular Activos Fijados (`scene_asset_links` - FR-012):**
   - En el bloque **Activos Fijados en Escena (FR-012)**, despliega el selector **Seleccionar activo + versión...** (prioriza automáticamente los activos `APPROVED` marcados con `✓`).
   - Selecciona `Set Estudio Michinoticiero (Principal) (v1 · APPROVED)` (y cualquier activo de personaje) y pulsa **Vincular**.
   - Verás la etiqueta verde fijando exactamente la versión (`v1 · APPROVED`). Si mañana se sube una `v2`, esta escena conservará la trazabilidad exacta de `v1` hasta que decidas cambiarla.
6. **Aprobar el plan de escenas (FR-006):** con el episodio en `DRAFT` o `IN_PREP`, un `CREATIVE_DIRECTOR` o `PRODUCER_ADMIN` revisa la tarjeta **Plan de escenas** del episodio:
   - **Aprobar plan** (requiere al menos una escena), o
   - **Pedir cambios** con un comentario obligatorio.
   - Cuenta la última decisión. Sin plan aprobado el episodio no puede pasar a `IN_PRODUCTION`.
   - Si cambias escenas después de aprobar, el plan sigue aprobado; pide una nueva revisión si el cambio es importante.
   - Para reordenar escenas usa las flechas: el orden se guarda en una sola operación, sin saltos ni duplicados.

---

### Paso 6: Generación IA, Plantillas y Manejo de Reintentos

**Rutas:** Botón **Generar con IA** en cada escena + `/dashboard/production` (`/dashboard/projects/[projectId]/production` y `/dashboard/production/templates`)

#### 6.1 Crear Plantillas de Prompt (Opcional — FR-014)
1. En el Sidebar, entra a **Producción** y selecciona la pestaña **Plantillas de Prompts (FR-014)** (o abre `/dashboard/production/templates`).
2. Pulsa **Nueva Plantilla**, define nombre, **Tipo de tarea** (`IMAGE_CONCEPT`, `TEXT_SCRIPT`, `VOICE_AUDIO` o `VIDEO_CLIP`), alcance (Workspace o Proyecto), proveedor y modelo por defecto.
3. Usa los botones de variables dinámicas para insertar etiquetas automáticas en el cuerpo:
   - `{{scene_description}}`, `{{scene_action}}`, `{{scene_dialogue}}`, `{{character_traits}}`, `{{linked_assets}}`, `{{episode_title}}`, `{{project_style}}`.
4. Pulsa **Guardar plantilla**.

#### 6.2 Lanzar una Generación desde una Escena
1. En **Desglose de Escenas** del episodio, pulsa **Generar con IA** en la tarjeta de la escena (ej. Escena #1).
2. Configura:
   - **Tipo de generación:** `Concepto Visual (Imagen)` (`IMAGE_CONCEPT`), `Guion / Diálogo (Texto)` (`TEXT_SCRIPT`), `Voz / Locución (Audio)` (`VOICE_AUDIO`) o `Clip Animado (Video)` (`VIDEO_CLIP`).
   - **Proveedor IA (FR-015):**
     - `Mock Studio (Integrado)` (`mock-studio`): activo siempre sin API keys externas; simula latencia real (2–3.5s) y produce salidas reales (PNG, WAV, SVG animado o texto).
     - `Google Gemini` (`google-gemini`): disponible automáticamente si `GEMINI_API_KEY` está configurada en el servidor (`gemini-2.5-flash` para texto e `imagen-3.0-generate-002` para imagen).
   - **Plantilla de Prompt:** elige una plantilla para interpolar automáticamente contexto + rasgos bloqueados, o pulsa **Autocompletar contexto + personajes**.
3. Revisa el recuadro **Estimación de Costo antes de ejecutar (PRD 6.2)** (ej. `~$0.0400 USD`) y pulsa **Confirmar y generar**.
4. La tarea se encola de forma asíncrona (`QUEUED` → `RUNNING` → `COMPLETED` | `FAILED`) con `idempotency_key` único. **Puedes cerrar el navegador:** el servidor completará el trabajo y persistirá el resultado en Supabase (`NFR-005`).

#### 6.3 Monitorear la Cola, Reintentar Fallos y Promover a Activo
1. Pulsa **Abrir Monitor de Producción** (o entra a **Producción** en el Sidebar).
2. Mientras existan tareas `QUEUED` o `RUNNING`, el monitor mostrará la insignia **`Live`** y se actualizará automáticamente cada 2.5 segundos (también dispones de **Refrescar** y **Procesar cola ahora**).
3. **Acciones disponibles según el estado de la tarea:**
   - Si está `QUEUED`: puedes pulsar **Cancelar**.
   - Si está `FAILED` o `CANCELLED` (**Resiliencia FR-017**): pulsa **Reintentar (#N+1)**. En el modal podrás corregir el prompt (por ejemplo, retirar `[SIMULATE_ERROR]` si estabas probando fallos) y lanzar el nuevo intento. El sistema crea un **registro nuevo** (`attempt_number + 1`, `parent_task_id`) **sin sobrescribir ni borrar el intento fallido**.
   - Si está `COMPLETED` con archivo generado: puedes visualizar/reproducir el resultado y pulsar **Promover a Activo** para copiarlo a la Biblioteca de Activos como `v1 (DRAFT)` con trazabilidad automática de origen IA (`SYNTHETIC_INTERNAL`).
4. Al completarse una generación de escena, el estado de la escena avanza automáticamente a `IN_REVIEW`.

---

### Paso 7: Bandeja de Revisión, Estación Multimedia y Puertas de Calidad

**Rutas:** `/dashboard/review`, `/dashboard/projects/[projectId]/review` y `/dashboard/projects/[projectId]/review/scenes/[sceneId]`

#### 7.1 Bandeja de Revisión
1. Haz clic en **Revisión** en el Sidebar.
2. En la parte superior verás el resumen de **Escenas en Revisión** (`IN_REVIEW`), **Cambios Solicitados** (`CHANGES_REQUESTED`), **Activos en Revisión** y **Bloqueos CRITICAL**.
3. Usa los filtros por estado (`Todas`, `Pendientes`, `IN_REVIEW`, `CHANGES_REQUESTED`, `APPROVED`), por **Episodio** o activa **Solo bloqueos críticos**.
4. Haz clic en **Estación de revisión** en la escena que deseas evaluar (también puedes abrirla directamente con el botón **Revisar** desde el desglose de escenas).
5. La pestaña **Activos y guiones** lista las versiones en `IN_REVIEW`. Desde ahí puedes **Aprobar** o **Pedir cambios** sin salir de la bandeja.

#### 7.2 Estación de Revisión de Escena (FR-020, FR-021, AC-06)
1. **Columna izquierda (Visor Multimedia y Contexto):**
   - Inspecciona todas las salidas `COMPLETED` de la escena en **Visor de Salidas Generadas**.
   - Haz clic en la tarjeta de la salida que deseas evaluar (verás su imagen/audio/texto firmado, el prompt exacto, el modelo y el costo).
   - Consulta abajo la acción, diálogo y activos fijados de la escena para validar continuidad.
2. **Columna derecha (Decisión y Observaciones QA):**
   - **Aprobar (`APPROVED`):** *(solo `PRODUCER_ADMIN`, `CREATIVE_DIRECTOR`, `QA_REVIEWER`)*. Fija la salida seleccionada como la **Salida Oficial (`Oficial ✓`)** mediante `generation_task_id`, cambia la escena a `APPROVED` y registra `SCENE_APPROVED` en `audit_logs`.
   - **Cambios (`CHANGES_REQUESTED`):** *(solo revisores/directores/admins)*. Selecciona severidad **`MINOR`** (ajuste recomendado) o **`CRITICAL`** (defecto bloqueante FR-022), escribe un comentario obligatorio y pulsa **Solicitar Cambios (CHANGES_REQUESTED)**.
   - **Comentar (`COMMENTED`):** *(disponible para cualquier miembro activo del workspace)*. Registra una nota u observación QA con severidad `INFO`, `MINOR` o `CRITICAL` sin cambiar el estado de la escena.
3. **Resolución de defectos:** en el **Historial de Revisiones**, cuando un defecto `MINOR` o `CRITICAL` ya haya sido corregido (por ejemplo, tras generar un segundo intento), el revisor pulsa **Marcar como resuelto** (`is_resolved = true`).

> **Importante:** No podrás aprobar una escena mientras tenga al menos un defecto `CRITICAL` en estado `ABIERTO`.

#### 7.3 Puertas de Calidad del Episodio (FR-022, AC-08)
Regresa al detalle del episodio (`/dashboard/projects/[projectId]/episodes/[episodeId]`) y revisa la tarjeta **Puertas de Calidad del Episodio (FR-022 / AC-08)**. El botón **Aprobar Episodio para Exportación** solo se desbloquea cuando los **4 controles** están en verde (`4/4 controles en verde`):

1. ✅ **Guion aprobado:** al menos una versión en `scripts` con estado `APPROVED`.
2. ✅ **Escenas aprobadas:** mínimo 1 escena y el 100% en estado `APPROVED` (ej. `3/3 escenas aprobadas`).
3. ✅ **Activos vinculados:** todos los activos enlazados a las escenas vía `scene_asset_links` están en estado `APPROVED`.
4. ✅ **Defectos CRITICAL:** `0` defectos `CRITICAL` abiertos en el episodio o cualquiera de sus escenas.

Cuando los 4 controles estén en verde, un `CREATIVE_DIRECTOR` o `PRODUCER_ADMIN` pulsa **Aprobar Episodio para Exportación**. El episodio pasa a `APPROVED` y aparece el botón **Ir a Exportación**.

---

### Paso 8: Mesa de Ensamble, Exportación y Paquete de Trazabilidad

**Rutas:** `/dashboard/export` y `/dashboard/projects/[projectId]/export`

1. Haz clic en **Exportación** en el Sidebar (o **Ir a Exportación** desde las Puertas de Calidad).
2. **1. Seleccionar Episodio para Ensamble:**
   - Los episodios en `APPROVED` o `EXPORTED` aparecen habilitados con insignia verde.
   - Los episodios no aprobados se muestran bloqueados con un enlace directo **Ver Puertas de Calidad**.
3. **2. Mesa de Ensamble:**
   - Verifica la línea de tiempo ordenada (`Escena #1`, `#2`, `#3`...), la duración total ensamblada frente a la duración objetivo, el costo acumulado de IA, la versión del guion maestro (`vN APPROVED`), la salida oficial seleccionada por escena y las licencias de cada activo vinculado.
4. **3. Lista de verificación automática (WP-4.4):** antes de crear la exportación el sistema revisa, escena por escena:
   - que cada escena tenga su **salida oficial aprobada** (la generación elegida en la revisión o un activo `RENDER`/`VIDEO` aprobado y vinculado);
   - que las escenas con diálogo tengan **voz**;
   - que los activos usados tengan **licencia completa** (origen, licencia y fuente) y **consentimiento vigente** si representan a una persona real;
   - **cero defectos `CRITICAL`** abiertos y una **duración planeada** dentro de ±10 % del objetivo.
   Si algún punto falla, la exportación no se crea y el centro muestra el detalle de lo que falta.
5. **4. Modo de entrega (PD-04):**
   - **Ensamble en la app (recomendado):** el servidor ensambla con FFmpeg las salidas oficiales de cada escena, con la voz aprobada, y genera los entregables de PD-05.
   - **Master externo (acabado en Clipchamp u otro editor):** pulsa **Descargar paquete de edición** (JSON con enlaces firmados por 7 días a cada salida, audio y subtítulo), edita fuera de la app y sube el **master final** (MP4) y, opcionalmente, tus subtítulos SRT/VTT. El master externo pasa por la misma validación técnica.
   - Marca las dos confirmaciones humanas obligatorias (licencias verificadas y ausencia de clonación no autorizada) y pulsa **Crear exportación**.
6. **Entregables (PD-05):** cada versión (`v1`, `v2`...) queda en `studio-assets/<workspace>/exports/<episodio>/vN/`:
   - `master-16x9.mp4` — H.264 High 1920×1080, 30 fps, 12–16 Mbps, AAC 48 kHz estéreo a −14 LUFS (pico ≤ −1 dBTP).
   - `vertical-9x16.mp4` — 1080×1920, máximo 90 s, con zonas seguras.
   - `subtitulos.es-MX.srt` y `subtitulos.es-MX.vtt`.
   - `miniatura-1280x720.jpg` y `portada-1080x1920.png`.
   - `paquete-produccion.json` — trazabilidad completa (brief, guion aprobado, escenas, salidas oficiales, prompts, proveedores, costos, licencias, consentimientos, aprobadores y la leyenda de contenido generado con IA).
7. **Estados de la exportación:** `PENDING` → `PROCESSING` (ensamble) → `VALIDATING` (pasó la validación con ffprobe y sonoridad) → `APPROVED`. Si algo falla queda en `FAILED` con el motivo visible. La página se actualiza sola mientras se procesa.
8. **Aprobación del master:** solo `PRODUCER_ADMIN` o `CREATIVE_DIRECTOR` pueden aprobar, y solo un master en `VALIDATING` cuya validación técnica pasó. Antes de aprobar, pulsa **Vista previa** para verlo. Al aprobar, el episodio pasa a `EXPORTED`. Un master aprobado ya no se puede modificar ni borrar.
9. **Descargas controladas (WP-4.5):** los botones de descarga solo aparecen en exportaciones `APPROVED`. Cada descarga se registra en la bitácora (`EXPORT_DOWNLOADED`) y entrega un enlace firmado de 60 segundos.

---

### Paso 9: Dashboard Operativo y Lectura de KPIs

**Ruta:** `/dashboard` (**Resumen** en el Sidebar)

El **Centro de Control Operativo** calcula en tiempo real desde PostgreSQL las métricas clave de tu piloto:

| Bloque | Indicador | Cómo se calcula y qué te indica |
| :--- | :--- | :--- |
| **Economía y Tiempos** | **Costo Total IA Acumulado** | Suma de `cost_amount` (USD) de todas las `generation_tasks` del workspace. Controla el presupuesto ejecutado. |
| **Economía y Tiempos** | **Costo Promedio Unitario** | Costo total dividido entre el total de episodios y entre el total de escenas. Mide la viabilidad económica por episodio. |
| **Economía y Tiempos** | **Tiempo Promedio IA** | Promedio de duración (`completed_at - started_at`) de las generaciones ejecutadas. Permite detectar cuellos de botella por proveedor. |
| **Economía y Tiempos** | **Episodios Exportados** | Episodios en estado `EXPORTED` sobre el total del estudio, junto con cuántos están `APPROVED` listos para exportar. |
| **Calidad y Retrabajo** | **Aprobación en 1ª Revisión (%)** | Porcentaje de escenas `APPROVED` que nunca pasaron por `CHANGES_REQUESTED` ni `REJECTED`. Mide la efectividad del brief y los prompts. |
| **Calidad y Retrabajo** | **Iteraciones Prom. / Escena** | Total de `generation_tasks` dividido entre el total de escenas. Valores altos indican retrabajo excesivo. |
| **Calidad y Retrabajo** | **Reutilización de Activos (%)** | Porcentaje de escenas que vinculan al menos un activo `APPROVED` de la biblioteca. Mide consistencia visual y ahorro operativo. |
| **Calidad y Retrabajo** | **Defectos CRITICAL Abiertos** | Conteo global de registros `reviews` con `severity = 'CRITICAL'` e `is_resolved = false`. Debe estar en `0` antes de entregas. |
| **Proveedores IA** | **Desglose por Proveedor y Modelo** | Tabla comparativa con tareas totales, OK / ERR, % de éxito, latencia promedio y costo USD por cada par `(provider, model)`. |
| **Gobierno** | **Bitácora de Auditoría Inmutable** | Últimos 10 eventos trazados en `audit_logs` en tiempo real con entidad, acción y marca de tiempo. |

### Paso 10: Reporte del piloto y decisión Go / No-Go

**Ruta:** `/dashboard/pilot` (**Seguimiento → Reporte del piloto**)

El reporte evalúa cada episodio con las métricas acordadas para el piloto (episodios de 90 s):

| Métrica | Qué mide | Go | Revisar | No-Go |
| :--- | :--- | :--- | :--- | :--- |
| M1 | Costo de IA por episodio | ≤ $14 | ≤ $21 | > $21 |
| M2 | Horas-persona (captura manual) | ≤ 16 | ≤ 32 | > 32 |
| M3 | Días hábiles del brief al master aprobado | ≤ 5 | ≤ 10 | > 10 |
| M4 | Intentos por toma aprobada | ≤ 2 | ≤ 3 | > 3 |
| M5 | Escenas aprobadas a la primera | ≥ 50 % | ≥ 30 % | < 30 % |
| M6 | Tareas de IA fallidas | ≤ 10 % | ≤ 25 % | > 25 % |
| M7 | Defectos críticos abiertos | 0 | — | > 0 (bloquea) |
| M8 | Activos y tomas con procedencia | 100 % | — | < 100 % (bloquea) |
| M9 | Calificación del panel, 1 a 5 (captura manual) | ≥ 4.0 | ≥ 3.0 | < 3.0 |

- **Captura manual:** elige un episodio en la tabla y, en **Datos manuales**, registra horas-persona (M2) y la calificación del panel (M9). Solo Producer Admin y Creative Director pueden hacerlo; cada cambio queda en la auditoría.
- **Decisión:** se calcula sobre el promedio de los episodios con master aprobado (se necesitan 3).
  - **No-Go:** algún episodio incumple M7 o M8, el costo promedio (M1) está en No-Go, o hay 2 o más métricas en No-Go.
  - **Go:** M7 y M8 se cumplen en todos los episodios, al menos 6 de las 7 métricas restantes están en Go y M1 está en Go o Revisar.
  - **Revisar:** cualquier otro caso.
- **Control de video nuevo:** la tabla marca en rojo los episodios con más de 45 s de video generado.
- **CSV:** los botones **CSV por episodio** y **CSV por escena** descargan los datos para hojas de cálculo.

### Paso 11: Auditoría, búsqueda y datos del workspace

- **Auditoría** (`/dashboard/admin/audit`): filtra por acción, entidad, usuario y fechas. **Descargar CSV** exporta hasta 5000 eventos con los mismos filtros.
- **Búsqueda:** escribe al menos 2 caracteres en el buscador de la cabecera. Reconoce variantes en español (p. ej. "conductores" encuentra "conductor") y solo muestra lo que tu rol puede ver.
- **Filtros por estado:** en **Proyectos** y en la lista de **Episodios** de cada proyecto, usa las pastillas de estado para acotar la lista.
- **Exportar datos del workspace** (**Administración → Miembros**, solo Producer Admin): descarga un JSON con proyectos, episodios, escenas, activos, tareas de IA, revisiones, exportaciones, auditoría y la lista de archivos guardados.
- **Anonimizar una cuenta:** suspende primero a la persona y pulsa **Anonimizar**. Su nombre pasa a "Usuario eliminado"; el historial se conserva. No se puede deshacer.

La operación técnica (respaldos, retención automática, rotación de secretos) está en [OPERACION.md](./OPERACION.md).

---

## 4. Solución de Problemas Frecuentes (FAQ / Troubleshooting)

### 1. ¿Por qué no puedo editar un guion o un activo aprobado?
Por diseño de integridad (**Regla FR-011**), cualquier versión en estado `APPROVED` en `scripts` o `assets` está protegida tanto en la interfaz como mediante **triggers en PostgreSQL** (`trg_protect_approved_script` y `trg_protect_approved_asset`). Esto evita que una edición silenciosa rompa la continuidad de escenas que ya fijaron esa versión.
- **Solución en Guiones:** ajusta el texto y haz clic en **Guardar como nueva versión (vN+1)** para crear un borrador nuevo.
- **Solución en Activos:** entra al detalle del activo y haz clic en **Subir nueva versión (vN+1)** para subir el archivo actualizado en estado `DRAFT` y volverlo a aprobar.

### 2. ¿Por qué está bloqueado el botón "Aprobar Episodio para Exportación" o no puedo exportar?
Las **Puertas de Calidad (FR-022 / AC-08)** se validan simultáneamente en la interfaz, en Server Actions y en triggers SQL (`trg_enforce_episode_quality_gates` y `trg_validate_export_insert`). Revisa en la tarjeta **Puertas de Calidad del Episodio** cuál de los 5 controles aparece en rojo:
1. Falta aprobar una versión de guion (`APPROVED`).
2. El episodio no tiene escenas o alguna escena sigue en `DRAFT`, `IN_REVIEW` o `CHANGES_REQUESTED`.
3. Algún activo vinculado a una escena todavía está en `DRAFT` o `IN_REVIEW` (ábrelo desde el enlace directo de la tarjeta y apruébalo).
4. Existe al menos un defecto con severidad **`CRITICAL`** sin resolver. Entra a la **Estación de revisión** de la escena indicada, corrige el problema y pulsa **Marcar como resuelto**.
5. Algún activo vinculado tiene un **consentimiento pendiente o vencido**: la licencia no está confirmada o, si representa a una persona real, falta el PDF de consentimiento, su alcance o la vigencia ya pasó. Sube una nueva versión del activo con el consentimiento completo.
6. **Verifica también tu rol:** solo `PRODUCER_ADMIN` y `CREATIVE_DIRECTOR` pueden aprobar episodios y masters; solo `EDITOR`, `CREATIVE_DIRECTOR` y `PRODUCER_ADMIN` pueden ensamblar exportaciones.

### 3. ¿Por qué no puedo aprobar una escena específica en la Estación de Revisión?
- Verifica que tu rol sea `PRODUCER_ADMIN`, `CREATIVE_DIRECTOR` o `QA_REVIEWER` (otros roles solo pueden usar la pestaña **Comentar**).
- Si aparece una alerta roja indicando defectos `CRITICAL` abiertos en esa escena, primero resuélvelos en el **Historial de Revisiones** con el botón **Marcar como resuelto**.

### 4. ¿Qué hago si una generación IA falla (`FAILED`) o se queda en cola (`QUEUED`)?
- **Si falló (`FAILED`):** lee el recuadro rojo **Error reportado por el proveedor** dentro de la tarjeta en **Producción**. Pulsa **Reintentar (#N+1)**, ajusta el prompt si es necesario (por ejemplo, elimina `[SIMULATE_ERROR]` si estabas en pruebas de QA) y lanza el nuevo intento. El intento fallido permanecerá intacto para auditoría.
- **Si sigue en `QUEUED` por más de unos segundos:** pulsa **Procesar cola ahora** en la barra superior de **Producción** (invoca `POST /api/tasks/process` de forma idempotente) o **Refrescar**.
- **Si `Google Gemini` aparece deshabilitado en el selector:** significa que la variable de entorno `GEMINI_API_KEY` no está configurada en el servidor (`.env.local` o Vercel). Mientras no se configure, utiliza `Mock Studio (Integrado)` (`mock-studio`), que funciona de inmediato sin claves externas.

### 5. No puedo ver una imagen o descargar un paquete después de varias horas
Las URLs del bucket privado `studio-assets` son **URLs firmadas temporales** (expiran a los 60 minutos por seguridad). Simplemente recarga la página o pulsa **Refrescar** para generar una nueva firma temporal válida.

---

## 5. Glosario Rápido del Estudio

- **Workspace:** Espacio de trabajo aislado que representa un estudio o unidad de producción. Separa miembros, roles, proyectos, archivos en `studio-assets` y registros de auditoría mediante RLS.
- **Brief Creativo (`creative_brief`):** Ficha estructurada del episodio que fija objetivo, audiencia, tono y restricciones antes de escribir el guion o generar imágenes.
- **Locked Traits (`locked_traits`):** Rasgos visuales inmutables definidos en la ficha de cada personaje (paleta de color, vestimenta base, estilo visual y reglas de no-cambio) que se inyectan en los prompts para preservar la consistencia.
- **Inmutabilidad FR-011:** Regla técnica y de negocio que bloquea cualquier modificación o borrado sobre versiones `APPROVED` de guiones y activos; todo cambio exige crear `v+1` en `DRAFT`.
- **Activos Fijados (`scene_asset_links`):** Vínculo exacto entre una escena y una versión específica (`v1`, `v2`...) de un personaje, escenario, prop o audio.
- **Salida Oficial (`generation_task_id` en `reviews`):** La generación IA específica elegida y aprobada por un revisor para representar oficialmente a una escena en el ensamble final.
- **Puerta de Calidad (`Quality Gate` / FR-022):** Conjunto de 5 controles automáticos (guion aprobado, escenas aprobadas, activos vinculados aprobados, consentimientos vigentes y cero defectos `CRITICAL` abiertos) que deben cumplirse al 100% antes de aprobar y exportar un episodio.
- **Paquete de producción (`paquete-produccion.json`):** Archivo JSON generado con cada exportación que consolida la evidencia de producción: brief, guion aprobado, línea de tiempo ordenada, salidas oficiales, prompts, proveedores, costos, licencias y consentimientos de activos, aprobadores, confirmación humana de derechos y la leyenda de contenido generado con IA.
- **Master externo:** Master final editado fuera de la app (por ejemplo en Clipchamp) a partir del paquete de edición y subido para su validación técnica y aprobación.
- **Ficha de personaje versionada:** Cada cambio en la ficha crea una nueva versión (`v2`, `v3`...) en `Borrador`; dirección la aprueba o la reabre, y el historial conserva cada versión.
