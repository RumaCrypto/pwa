/** Spanish source text of the Privacy Policy; Markdown subset read by parseLegal. */
export const PRIVACY_ES = `
## 1. Responsable y alcance

1.1. Esta Política de Privacidad explica cómo se recopilan, usan, comparten y protegen los datos personales de quienes usan la plataforma RUMA, disponible en app.ruma.live (la "Plataforma").

1.2. El responsable del tratamiento es Daniel Arroyo, con RUC 0930875299001 y domicilio en Guayaquil, Ecuador, quien opera la Plataforma bajo la marca RUMA ("RUMA", "nosotros"). Contacto para temas de privacidad: info@ruma.live.

1.3. Esta Política cumple la Ley Orgánica de Protección de Datos Personales del Ecuador (LOPDP) y forma parte de los Términos y Condiciones de RUMA. Las palabras con mayúscula inicial tienen el significado que les dan esos Términos.

1.4. Al registrarse y aceptar esta Política, el Usuario declara que la leyó y la entiende. Cuando un tratamiento requiere su consentimiento, se le pedirá de forma expresa y separada.

## 2. Qué datos se tratan y quién los trata

RUMA no almacena datos personales de los Usuarios en servidores propios. Los datos que el servicio necesita los tratan terceros especializados, cada uno para una función concreta.

| Dato | Quién lo trata | Para qué |
| Correo electrónico y llave de acceso (passkey) | Privy | Iniciar sesión y crear la Cuenta de autocustodia |
| Dirección de la Cuenta de autocustodia | Privy y la red blockchain, que es pública | Recibir y enviar USDC |
| Documento de identidad, selfie y otros datos de verificación (KYC) | P2P.me | Verificar la identidad del Usuario |
| Datos de la Operación: montos, fechas, número de orden | Protocolo P2P | Ejecutar la Operación y resolver disputas |
| Datos bancarios del Usuario | Viajan cifrados directamente al Comerciante. Ni RUMA ni P2P.me pueden verlos | Enviar o recibir la moneda local |
| Dirección IP, navegador y registros técnicos | Vercel, que aloja la Plataforma | Funcionamiento, seguridad y monitoreo de errores |
| Correo de quienes se suscriben a novedades en ruma.live | RUMA | Enviar novedades, solo con consentimiento |
| Mensajes enviados a soporte | RUMA | Atender consultas y reclamos |

La huella o el reconocimiento facial de la passkey se verifican dentro del dispositivo del Usuario: RUMA no los recibe. RUMA tampoco conoce ni guarda las claves privadas de la Cuenta de autocustodia.

## 3. Para qué se usan los datos y base legal

Cada uso de datos se apoya en una base legal reconocida por la LOPDP.

| Finalidad | Base legal |
| Iniciar sesión y operar la Cuenta de autocustodia | Ejecución del contrato (Términos y Condiciones) |
| Verificar la identidad del Usuario | Obligación legal y ejecución del contrato. El consentimiento para los datos biométricos lo pide P2P.me |
| Ejecutar Operaciones y gestionar disputas | Ejecución del contrato |
| Mantener la seguridad de la Plataforma, prevenir fraude y monitorear errores | Interés legítimo de RUMA |
| Responder requerimientos de jueces, fiscalía u otras autoridades | Obligación legal |
| Atender consultas de soporte | Ejecución del contrato |
| Enviar novedades y promociones | Consentimiento expreso, que el Usuario puede retirar en cualquier momento |

3.1. RUMA no vende ni alquila datos personales.

3.2. RUMA no toma decisiones automatizadas sobre los Usuarios. El Protocolo P2P puede asignar Comerciantes o fijar límites de forma automática, según sus propias reglas.

## 4. Terceros que tratan datos

Estos terceros prestan partes del servicio y tratan los datos según sus propias políticas de privacidad, que también aplican al Usuario.

| Tercero | Función |
| Privy | Inicio de sesión y Cuenta de autocustodia |
| P2P.me y sus operadores | Verificación de identidad (KYC) y ejecución de Operaciones |
| Comerciante asignado | Recibe los datos bancarios cifrados para enviar o recibir la moneda local |
| Vercel | Alojamiento de la Plataforma y monitoreo de errores |
| Autoridades competentes (UAFE, Fiscalía, jueces, SRI) | Solo ante un requerimiento legal válido |

4.1. Transferencias internacionales. Privy y Vercel operan desde el exterior, principalmente Estados Unidos, y P2P.me opera fuera del Ecuador. Al aceptar esta Política, el Usuario consiente estas transferencias, necesarias para prestar el servicio, conforme a la LOPDP.

4.2. Si RUMA incorpora otro proveedor que trate datos personales, actualizará esta Política.

4.3. Si RUMA se reorganiza, se fusiona o vende su negocio, la Plataforma y los pocos datos que RUMA trata pueden pasar al nuevo titular, que deberá respetar esta Política.

## 5. Conservación, seguridad y blockchain

5.1. Como RUMA no almacena datos de los Usuarios en servidores propios, los plazos de conservación de los datos de acceso, verificación y Operaciones los fijan Privy, P2P.me y Vercel en sus políticas. RUMA conserva los correos de su lista de novedades hasta que la persona se dé de baja, y los mensajes de soporte mientras sean necesarios para atender el caso o lo exija la ley.

5.2. RUMA diseñó la Plataforma para no guardar datos personales, lo que reduce el riesgo de filtraciones. Los terceros que tratan datos aplican sus propias medidas de seguridad, y la comunicación con la Plataforma va cifrada. Ningún sistema es totalmente seguro, por lo que RUMA no puede garantizar que nunca ocurra una vulneración.

5.3. Si ocurre una vulneración de seguridad que afecte datos personales, RUMA la notificará a la autoridad de protección de datos y a los Usuarios afectados, en la forma y los plazos que exige la LOPDP.

5.4. Blockchain. Las transacciones con USDC quedan registradas en una red blockchain pública y permanente. RUMA no puede modificarlas ni borrarlas. RUMA no publica la relación entre la identidad del Usuario y la dirección de su Cuenta de autocustodia, pero terceros podrían deducirla analizando la blockchain.

5.5. El Usuario también debe proteger sus datos: no compartir sus credenciales y avisar a RUMA de inmediato si sospecha un acceso no autorizado.

## 6. Derechos del Usuario

6.1. Conforme a la LOPDP, el Usuario tiene derecho a:

- Acceso: saber qué datos suyos trata RUMA y para qué.
- Rectificación y actualización: corregir datos inexactos o incompletos.
- Eliminación: pedir que se borren sus datos cuando ya no sean necesarios.
- Oposición: oponerse a ciertos tratamientos, como el envío de publicidad.
- Portabilidad: recibir sus datos en un formato estructurado y de uso común.
- Suspensión del tratamiento: pedir que se limite el uso de sus datos en los casos que prevé la ley.
- No ser objeto de decisiones automatizadas que le afecten sin intervención humana.
- Retirar su consentimiento en cualquier momento, sin que eso afecte los tratamientos hechos antes.

6.2. Para ejercer estos derechos, el Usuario debe escribir a info@ruma.live desde el correo registrado, indicando qué derecho ejerce. RUMA puede pedirle que confirme su identidad y responderá en los plazos que fija la LOPDP.

6.3. Algunos datos no los controla RUMA directamente: los de acceso los tiene Privy y los de verificación, P2P.me. Si el Usuario pide acceder a ellos o eliminarlos, RUMA lo orientará o trasladará su solicitud a ese tercero. Los registros en blockchain no pueden borrarse, y P2P.me puede estar obligado a conservar datos de verificación por normas de prevención de lavado de activos.

6.4. Si el Usuario considera que sus derechos no fueron atendidos, puede presentar un reclamo ante la Superintendencia de Protección de Datos Personales del Ecuador.

## 7. Disposiciones finales

### Cookies y tecnologías similares

7.1. La Plataforma solo usa las cookies y el almacenamiento local necesarios para funcionar y mantener la sesión iniciada. No usa cookies de publicidad ni de seguimiento, ni herramientas de analítica como Google Analytics. Si en el futuro RUMA incorpora alguna, actualizará esta Política y pedirá consentimiento cuando la ley lo exija.

### Menores de edad

7.2. La Plataforma es solo para mayores de 18 años. Si RUMA detecta que un menor la usa, bloqueará su acceso y pedirá a los terceros correspondientes eliminar sus datos, salvo los que la ley obligue a conservar.

### Cambios a esta Política

7.3. RUMA puede actualizar esta Política. Los cambios importantes se avisarán en la Plataforma o por correo antes de que entren en vigencia. Si un cambio requiere un nuevo consentimiento, RUMA lo pedirá de forma expresa.

### Contacto

7.4. Para cualquier pregunta sobre esta Política o sobre sus datos, el Usuario puede escribir a info@ruma.live. Responsable: Daniel Arroyo, RUC 0930875299001, Guayaquil, Ecuador.
`;
