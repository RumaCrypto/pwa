/** English translation of the Privacy Policy; the Spanish text prevails. */
export const PRIVACY_EN = `
## 1. Controller and scope

1.1. This Privacy Policy explains how the personal data of people who use the RUMA platform, available at app.ruma.live (the "Platform"), is collected, used, shared and protected.

1.2. The data controller is Daniel Arroyo, with RUC 0930875299001 and domiciled in Guayaquil, Ecuador, who operates the Platform under the RUMA brand ("RUMA", "we"). Contact for privacy matters: info@ruma.live.

1.3. This Policy complies with Ecuador's Organic Personal Data Protection Law (LOPDP) and forms part of RUMA's Terms and Conditions. Capitalized words have the meaning given to them in those Terms.

1.4. By registering and accepting this Policy, the User states that they have read and understand it. When a processing activity requires their consent, it will be requested expressly and separately.

## 2. What data is processed and who processes it

RUMA does not store Users' personal data on its own servers. The data the service needs is processed by specialized third parties, each for a specific function.

| Data | Processed by | Purpose |
| Email and passkey | Privy | Signing in and creating the Self-custody account |
| Self-custody account address | Privy and the blockchain network, which is public | Receiving and sending USDC |
| ID document, selfie and other verification data (KYC) | P2P.me | Verifying the User's identity |
| Transaction data: amounts, dates, order number | P2P Protocol | Executing the Transaction and resolving disputes |
| User's bank details | They travel encrypted directly to the Merchant. Neither RUMA nor P2P.me can see them | Sending or receiving local currency |
| IP address, browser and technical logs | Vercel, which hosts the Platform | Operation, security and error monitoring |
| Email of people who subscribe to news on ruma.live | RUMA | Sending news, only with consent |
| Messages sent to support | RUMA | Handling questions and complaints |

The fingerprint or face recognition of the passkey is checked on the User's device: RUMA does not receive it. Nor does RUMA know or keep the private keys of the Self-custody account.

## 3. What the data is used for and legal basis

Each use of data rests on a legal basis recognized by the LOPDP.

| Purpose | Legal basis |
| Signing in and operating the Self-custody account | Performance of the contract (Terms and Conditions) |
| Verifying the User's identity | Legal obligation and performance of the contract. Consent for biometric data is requested by P2P.me |
| Executing Transactions and handling disputes | Performance of the contract |
| Keeping the Platform secure, preventing fraud and monitoring errors | RUMA's legitimate interest |
| Responding to requests from judges, prosecutors or other authorities | Legal obligation |
| Handling support questions | Performance of the contract |
| Sending news and promotions | Express consent, which the User may withdraw at any time |

3.1. RUMA does not sell or rent personal data.

3.2. RUMA does not make automated decisions about Users. The P2P Protocol may assign Merchants or set limits automatically, under its own rules.

## 4. Third parties that process data

These third parties provide parts of the service and process data under their own privacy policies, which also apply to the User.

| Third party | Role |
| Privy | Sign-in and Self-custody account |
| P2P.me and its operators | Identity verification (KYC) and execution of Transactions |
| Assigned Merchant | Receives the encrypted bank details to send or receive local currency |
| Vercel | Hosting of the Platform and error monitoring |
| Competent authorities (UAFE, Prosecutor's Office, judges, SRI) | Only upon a valid legal request |

4.1. International transfers. Privy and Vercel operate from abroad, mainly the United States, and P2P.me operates outside Ecuador. By accepting this Policy, the User consents to these transfers, which are necessary to provide the service, under the LOPDP.

4.2. If RUMA adds another provider that processes personal data, it will update this Policy.

4.3. If RUMA reorganizes, merges or sells its business, the Platform and the little data RUMA processes may pass to the new owner, who must respect this Policy.

## 5. Retention, security and blockchain

5.1. Since RUMA does not store Users' data on its own servers, the retention periods for access, verification and Transaction data are set by Privy, P2P.me and Vercel in their policies. RUMA keeps the emails on its news list until the person unsubscribes, and support messages for as long as needed to handle the case or as required by law.

5.2. RUMA designed the Platform not to keep personal data, which reduces the risk of leaks. The third parties that process data apply their own security measures, and communication with the Platform is encrypted. No system is completely secure, so RUMA cannot guarantee that a breach will never occur.

5.3. If a security breach affecting personal data occurs, RUMA will notify the data protection authority and the affected Users, in the manner and within the time limits required by the LOPDP.

5.4. Blockchain. USDC transactions are recorded on a public and permanent blockchain network. RUMA cannot modify or delete them. RUMA does not publish the link between the User's identity and their Self-custody account address, but third parties could infer it by analyzing the blockchain.

5.5. The User must also protect their data: not share their credentials and notify RUMA immediately if they suspect unauthorized access.

## 6. User rights

6.1. Under the LOPDP, the User has the right to:

- Access: know what data of theirs RUMA processes and why.
- Rectification and update: correct inaccurate or incomplete data.
- Deletion: ask for their data to be deleted when it is no longer needed.
- Objection: object to certain processing, such as receiving advertising.
- Portability: receive their data in a structured and commonly used format.
- Suspension of processing: ask for the use of their data to be restricted in the cases provided by law.
- Not be subject to automated decisions that affect them without human intervention.
- Withdraw their consent at any time, without affecting processing carried out before.

6.2. To exercise these rights, the User must write to info@ruma.live from their registered email, stating which right they are exercising. RUMA may ask them to confirm their identity and will respond within the time limits set by the LOPDP.

6.3. Some data is not directly controlled by RUMA: access data is held by Privy and verification data by P2P.me. If the User asks to access or delete it, RUMA will guide them or pass their request on to that third party. Blockchain records cannot be deleted, and P2P.me may be required to keep verification data under anti-money laundering rules.

6.4. If the User believes their rights were not respected, they may file a complaint with Ecuador's Superintendency of Personal Data Protection.

## 7. Final provisions

### Cookies and similar technologies

7.1. The Platform only uses the cookies and local storage needed to work and keep the session signed in. It does not use advertising or tracking cookies, nor analytics tools such as Google Analytics. If RUMA adds any in the future, it will update this Policy and ask for consent where the law requires it.

### Minors

7.2. The Platform is only for people aged 18 or over. If RUMA detects that a minor is using it, it will block their access and ask the relevant third parties to delete their data, except for data the law requires to be kept.

### Changes to this Policy

7.3. RUMA may update this Policy. Material changes will be announced on the Platform or by email before they take effect. If a change requires new consent, RUMA will request it expressly.

### Contact

7.4. For any question about this Policy or about their data, the User can write to info@ruma.live. Controller: Daniel Arroyo, RUC 0930875299001, Guayaquil, Ecuador.
`;
