/** English translation of the Terms; the Spanish text prevails. */
export const TERMS_EN = `
## 1. Who we are and acceptance

1.1. These Terms and Conditions (the "Terms") govern the use of the RUMA web platform, available at app.ruma.live (the "Platform"). The Platform is operated by Daniel Arroyo, an individual with RUC 0930875299001, domiciled in Guayaquil, under the RUMA brand ("RUMA", "we").

1.2. By creating an account, ticking the acceptance box or using the Platform, the User states that they have read, understood and accept these Terms and the [Privacy Policy](/legal/privacy). This electronic acceptance has the same validity as a signature, under Ecuador's Law on Electronic Commerce, Electronic Signatures and Data Messages.

1.3. If the User does not agree with these Terms, they must not use the Platform.

1.4. Nothing in these Terms limits the rights that the Organic Consumer Protection Law grants the User on a non-waivable basis.

## 2. Definitions

- User: an adult individual who creates an account and uses the Platform.
- USDC: a stable digital asset issued by Circle Internet Financial, a third party unrelated to RUMA. It is not legal tender in Ecuador nor a bank deposit.
- Self-custody account: a digital tool, built with technology from Privy (a third party independent of RUMA), with which the User holds and controls their USDC. The User accesses it with their email or with a passkey on their device, such as their fingerprint or face recognition. Only the User controls access to it.
- P2P Protocol: the decentralized P2P.me protocol and its smart contracts, operated by third parties, which connect Users with Merchants.
- Merchant or Liquidity Provider: an independent person or company, assigned by the P2P Protocol, that sends or receives local currency in exchange for USDC.
- Transaction: a purchase, sale or QR code payment of USDC made through the Platform.
- Escrow: the smart contract mechanism that locks the USDC during a Transaction until it is completed, expires or a dispute is resolved.

## 3. Nature of the service

3.1. RUMA is a technology provider. The Platform is an interface that connects the User's Self-custody account with the P2P Protocol.

3.2. RUMA is not a bank, a cooperative, a Specialized Electronic Deposit and Payment Company (SEDPES), an electronic wallet under the rules of the Central Bank of Ecuador, an exchange house, an investment advisor or an entity of the national financial system.

3.3. RUMA does not receive, hold or transfer Users' money, either in local currency or in dollars. Local currency payments are made directly between the User's bank account and the Merchant's.

3.4. RUMA does not hold digital assets in custody. The keys to the Self-custody account are generated and remain under the User's control. RUMA cannot access, freeze, recover or transfer the User's USDC.

3.5. RUMA is not a party to Transactions. Each Transaction is entered into between the User and an independent Merchant, through the P2P Protocol.

3.6. The Platform does not offer interest, yields or guaranteed gains on balances.

3.7. Currently, when a User pays at a business with a QR code, the business receives dollars by local bank transfer from the Merchant, not USDC. USDC is not an authorized means of payment in Ecuador.

## 4. Registration, eligibility and identity verification

4.1. To use the Platform the User must:

- be an individual aged 18 or over, with legal capacity to contract;
- reside in a country where the service is available and its use is not prohibited;
- not appear on national or international sanctions lists, nor act on behalf of someone who does;
- have a single personal account.

4.2. The User must complete the identity verification (KYC) required by the P2P Protocol. It is done directly by P2P.me: RUMA does not receive or keep those documents. It may include their ID document, a selfie and contact details. Without that verification, some features or limits may not be available.

4.3. The User states that the information they provide is true, complete and current, and undertakes to keep it so.

4.4. The account is personal and non-transferable. The User may not lend it, sell it or operate on behalf of third parties.

4.5. The User is solely responsible for protecting their device, their email, their passkeys, codes and access to their Self-custody account. If they lose that access, RUMA cannot recover their funds.

## 5. P2P Transactions

### Buying USDC

5.1. The User chooses the amount and the payment method. They then send the exact amount, in a single transfer, from a bank account in their name, to the Merchant account shown and within the stated time. When the Merchant confirms the payment, the P2P Protocol releases the USDC to the User's Self-custody account.

5.2. The User must only mark the Transaction as paid once the transfer has left their account.

### Selling USDC and QR payments

5.3. The User enters a bank account in their name and confirms. Their USDC are locked in Escrow until the Merchant pays the local currency and the Escrow releases them. Bank details travel encrypted directly to the Merchant: neither RUMA nor P2P.me can see them. A QR code payment is treated as a sale: the User must check the payee and the amount before confirming.

5.4. While the USDC are in Escrow, neither the User nor RUMA can move or recover them.

### Merchants

5.5. The P2P Protocol assigns the Merchant automatically. The User cannot choose it. Merchants, P2P.me and its operators are third parties independent of RUMA. Each Merchant is solely responsible for the local currency it sends or receives, and for meeting its own licensing, tax and anti-money laundering obligations in its country.

### Timing and expiry

5.6. A Transaction can complete in a few minutes, but timing depends on banks, Merchants and the blockchain network, and is not guaranteed.

5.7. If nobody accepts the order or a step is not completed in time, the Transaction expires. In a sale that expires before the local currency is sent, the USDC return to the User's Self-custody account. In a purchase that expires after the User has paid, they must write to support with the order number and the receipt. Handling that claim falls to the P2P Protocol, under its own rules, and the refund of the local currency is made by the Merchant. RUMA does not guarantee it.

### Receipts and disputes

5.8. Screenshots, notifications or messages are not proof of payment. The User must keep their bank receipts for at least 180 days.

5.9. If the User paid and did not receive USDC, or if their USDC are locked and they did not receive the local currency, they can open a dispute from the Platform within the stated period. The dispute is resolved by the P2P Protocol under its own rules. RUMA only helps open it, send evidence and follow its status, and does not decide the outcome.

5.10. Transactions recorded on the blockchain are irreversible. RUMA cannot cancel, reverse or modify them.

5.11. User errors (wrong account, amount or payee) cannot be recovered by RUMA. Holds or reversals made by a bank must be resolved directly with that bank.

### Limits and exchange rate

5.12. There are minimum and maximum amounts per Transaction, per day and per period. They vary by country, payment method and verification level. RUMA may set limits lower than those of the P2P Protocol.

5.13. The exchange rate is set by the P2P Protocol using reference prices and may differ from official rates. Before confirming, the Platform shows the final amount of the Transaction.

5.14. RUMA and Merchants will never ask the User to complete a Transaction outside the Platform. Any such request must be treated as a fraud attempt.

## 6. Fees and taxes

6.1. RUMA charges a fee of up to 0.25% of the amount of each Transaction, deducted in USDC. This percentage may change under clause 6.3. The P2P Protocol and Merchants may apply their own spread. Before confirming, the Platform shows the total the User will pay or receive.

6.2. Banks, payment methods and the blockchain network may charge additional fees, which RUMA does not control.

6.3. RUMA may create or change fees by giving prior notice on the Platform. Changes do not affect Transactions already confirmed.

6.4. By confirming a Transaction, the User authorizes the fee to be charged. The fee is only charged if the Transaction completes successfully. If it expires, is cancelled or is not completed, it is not charged.

6.5. The User is solely responsible for declaring and paying the taxes arising from their Transactions, including Income Tax and the Currency Outflow Tax where applicable, and for complying with the exchange rules of their country.

## 7. Prohibited uses and anti-money laundering

7.1. The User undertakes not to use the Platform to:

- launder assets, finance terrorism or other crimes, or evade sanctions;
- operate with funds of illicit origin or that do not belong to them;
- pay or collect from or to third-party accounts;
- defraud Merchants, other Users or RUMA;
- evade taxes, exchange controls or the geographic restrictions of the service;
- use USDC as a means of payment where the law does not allow it;
- create multiple accounts, attack the Platform, exploit its flaws or interfere with its operation.

7.2. The User states, under their own responsibility, that the funds they use in their Transactions are of lawful origin.

7.3. RUMA may request additional information or documents about the origin of funds. It may also report unusual or suspicious transactions to the Financial and Economic Analysis Unit (UAFE) or to the competent authority, and provide information when an authority legally requires it.

7.4. If the funds the User receives are linked to fraud or crimes, their bank may freeze their account even if they acted in good faith. RUMA is not liable for those holds.

## 8. Risks of digital assets

By using the Platform, the User acknowledges and accepts these risks:

- Not legal money: USDC is not legal tender in Ecuador nor an authorized means of payment. Nor is it a bank deposit or covered by Deposit Insurance.
- Issuer: the value of USDC depends on Circle, its issuer. If the issuer fails or USDC loses its parity with the dollar, the User may lose money.
- Technology: smart contracts, the blockchain network and the P2P Protocol may fail, be attacked, be paused or change their rules.
- Third parties: RUMA depends on the P2P Protocol, Privy, Merchants, banks, payment methods and price providers, which it does not control.
- Self-custody: if the User loses access to their Self-custody account or credentials, nobody can recover their funds.
- Regulation: laws on digital assets may change in Ecuador or in other countries and limit or prevent the service.

RUMA does not guarantee gains, yields or the value of USDC, and nothing on the Platform is financial, legal or tax advice.

## 9. Limitation of liability and indemnity

9.1. The Platform is offered "as is" and "as available". RUMA will make reasonable efforts for it to work well, but does not guarantee that it is free of errors or interruptions.

9.2. To the extent permitted by Ecuadorian law, RUMA is not liable for:

- acts or omissions of Merchants, the P2P Protocol, Privy, Circle, banks or other third parties;
- failures of the blockchain network, smart contracts or the P2P Protocol;
- losses due to User errors, loss of their access to the Self-custody account or failure to follow these Terms;
- changes in the value of USDC or in the exchange rate;
- indirect damages, lost profits or loss of opportunities;
- acts of God or force majeure events.

9.3. To the extent permitted by law, RUMA's total liability to the User will not exceed the amount of fees the User paid to RUMA in the 12 months before the event giving rise to the claim.

9.4. These limitations do not apply when the damage is due to RUMA's wilful misconduct or gross negligence, nor in cases where the Organic Consumer Protection Law does not allow liability to be limited.

9.5. The User undertakes to hold RUMA, its partners and collaborators harmless from third-party claims caused by their breach of these Terms or of the law.

## 10. Suspension, blocking and termination

10.1. RUMA may limit, suspend or close a User's access to the Platform when:

- they breach these Terms or the law;
- there are signs of fraud, money laundering or other illicit activity;
- they do not complete identity verification or do not provide the requested information;
- a competent authority orders it.

10.2. When the law allows it and it does not affect an investigation, RUMA will tell the User the reason.

10.3. Since the USDC are in the User's Self-custody account, closing their RUMA account does not take away their ownership of their USDC. They will still have access to them with their own credentials, outside the Platform.

10.4. The User may stop using the Platform at any time. Before doing so, they can export the key of their Self-custody account to keep using their USDC in another compatible application, and ask info@ruma.live to delete their access data. It is best that they have no pending Transactions.

10.5. RUMA may modify, pause or discontinue the Platform, or stop offering it in a country, with reasonable notice.

## 11. Personal data

11.1. RUMA processes the User's personal data in accordance with Ecuador's Organic Personal Data Protection Law and its [Privacy Policy](/legal/privacy), which forms part of these Terms.

11.2. RUMA does not store Users' personal data on its own servers. Access data is managed by Privy, identity verification is done by P2P.me and bank details travel encrypted directly to the Merchant.

11.3. Those third parties process data under their own privacy policies, and some are outside Ecuador. RUMA provides information to authorities only when the law requires it.

11.4. The User may exercise their rights of access, rectification, deletion, objection and portability by writing to info@ruma.live. Some data must be kept due to legal anti-money laundering obligations.

11.5. Blockchain transactions are public and permanent. RUMA cannot delete them.

11.6. RUMA may send the User necessary service notices, such as changes to these Terms, security alerts or the status of a Transaction. RUMA will only send news or promotions if the User expressly authorizes it, and they may withdraw that authorization at any time.

## 12. Final provisions

### Intellectual property

12.1. The RUMA brand, its logo, the design and the software of the Platform belong to RUMA. The User is granted a limited, personal, revocable and non-transferable license to use the Platform under these Terms.

### Changes to these Terms

12.2. RUMA may modify these Terms. Material changes will be announced on the Platform or by email at least 15 days before they take effect. If the User keeps using the Platform after that date, they are deemed to accept the changes. If they do not agree, they may stop using the Platform.

### Governing law and dispute resolution

12.3. These Terms are governed by the laws of the Republic of Ecuador.

12.4. For any claim, the User must first write to info@ruma.live. RUMA will respond within 15 business days.

12.5. If no agreement is reached, the parties may go to mediation at a mediation center in Guayaquil. If mediation does not resolve the dispute, the judges of Guayaquil will have jurisdiction, without prejudice to the rights the law grants the User as a consumer.

### Other provisions

12.6. If any clause is declared invalid, the others remain in force.

12.7. RUMA not enforcing a clause at a given time does not mean it waives it.

12.8. The User may not assign their rights under these Terms without RUMA's authorization.

### Contact

12.9. Support: info@ruma.live · Privacy: info@ruma.live · Address: Guayaquil.
`;
