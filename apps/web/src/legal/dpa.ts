import { site } from '@/config';

import type { LegalDocument } from './types';

export const dpa: LegalDocument = {
  title: 'Data processing agreement',
  updated: '2026-11-29',
  intro: [
    `This agreement forms part of the Cloud service terms between the guesthouse or homestay that subscribes (the "Controller") and ${site.operator} (the "Processor"). It applies when the Processor handles personal data for the Controller through the ${site.name} Cloud service.`,
    "It is drafted with the Sri Lanka Personal Data Protection Act, No. 9 of 2022, as amended, in mind (the \"Act\"), in particular its provisions on controllers and processors and on processing outside Sri Lanka. Section references and the instruments the Data Protection Authority requires must be checked by counsel against the Act, the commencement orders and the Authority's directives in force at the time of signing.",
  ],
  sections: [
    {
      h: '1. Parties and roles',
      p: [
        'The Controller decides which personal data is recorded in the app and for what purpose. The Processor stores and processes that data only to provide the Cloud service. For its own account, billing and website data the Processor is a controller in its own right; that processing is described in the privacy notice, not here.',
      ],
    },
    {
      h: '2. Subject matter and duration',
      p: [
        'Subject matter: hosting, synchronisation, backup and import of the Controller\'s bookkeeping and guest records.',
        'Duration: from activation of the Cloud service until all Controller data has been deleted or returned under section 11.',
      ],
    },
    {
      h: '3. Nature and purpose of processing',
      li: [
        'Storing records and keeping them in step between the Controller\'s devices.',
        'Daily backups and restore points for 30 days.',
        'Staff accounts with roles set by the Controller.',
        'Extracting booking details from confirmations the Controller forwards: not offered yet. If it is offered later, it applies only to a Controller who uses it, and only after the provider is named in the sub-processor list.',
        'Support, at the Controller\'s request.',
      ],
    },
    {
      h: '4. Categories of data subjects',
      li: ['Guests of the Controller.', 'The Controller\'s owner, managers and staff who use the app.', 'Suppliers, drivers and other business contacts the Controller records.'],
    },
    {
      h: '5. Categories of personal data',
      li: [
        'Guests: name, country, phone or WhatsApp number, e-mail address, stay dates, room, charges and payments, notes entered by the Controller.',
        'Optional and only on the Controller\'s instruction with the guest\'s agreement: passport number and passport photo, encrypted on the device before upload and deleted automatically after the retention period the Controller sets.',
        'Staff: name, role, sign-in e-mail address, actions recorded in the audit log.',
        'Business contacts: name and phone number.',
        'The service is not intended for special categories of personal data. The Controller should not enter health, religious or similar information in free-text fields. Records of guests who are children are entered only where the Controller has a lawful reason.',
      ],
    },
    {
      h: '6. Obligations of the Processor',
      li: [
        'Process personal data only on the Controller\'s documented instructions. Using the app\'s features is such an instruction. The Processor tells the Controller if it believes an instruction breaks the law.',
        'Ensure that everyone with access is bound by confidentiality.',
        'Apply the security measures in section 9.',
        'Help the Controller answer requests from data subjects (access, correction, erasure, withdrawal of consent) by providing export and deletion tools and reasonable assistance.',
        'Help the Controller with impact assessments and dealings with the Data Protection Authority where the processing by the Processor is concerned.',
        'Keep records of the processing carried out for the Controller.',
        'Not use Controller data for its own purposes, not sell it, and not use it to train language models.',
      ],
    },
    {
      h: '7. Sub-processors',
      p: [
        'The Controller authorises the sub-processors listed below. The Processor binds each of them by written contract to data protection duties equivalent to this agreement and remains responsible for them. The Processor gives at least 30 days\' notice by e-mail before adding or replacing a sub-processor; the Controller may object and, if the objection cannot be resolved, cancel the Cloud service with a refund of the unused period.',
      ],
    },
    {
      h: '8. Processing outside Sri Lanka',
      p: [
        'Controller data is stored in the hosting region named in the sub-processor list, which is outside Sri Lanka. Sub-processors may process data in further countries as stated in that list.',
        'The Processor transfers personal data outside Sri Lanka only (a) in compliance with the Act\'s rules on cross-border data flows, and (b) on the basis of binding and enforceable commitments from the recipient that give the data protection substantially the same as the Act requires, using the instruments specified by the Data Protection Authority (such as approved contractual clauses) once these are in force, and equivalent contractual clauses until then.',
        'The Processor keeps a written assessment of each transfer (recipient, country, data, safeguards, access by authorities) and the signed instruments, and gives the Controller a copy on request.',
        'The Processor does not rely on a data subject\'s consent as the basis for routine transfers.',
        'If the law or a directive of the Authority changes so that a transfer is no longer permitted, the Processor tells the Controller without delay and the parties agree a remedy, which may include a different hosting region or ending the Cloud service.',
      ],
    },
    {
      h: '9. Security measures',
      li: [
        'Encryption in transit (TLS) and at rest.',
        'Each property\'s data separated from every other property by database row-level access rules; access only for signed-in members of that property.',
        'Financial records are append-only: they cannot be edited or deleted, only corrected by a new, visible entry. Every change is recorded in an audit log.',
        'Passport details encrypted on the device before upload; the Processor cannot read them.',
        'Administrative access limited to named staff, with multi-factor sign-in, and logged.',
        'Daily backups, each kept for 30 days as a restore point.',
        'Secrets kept in the hosting providers\' secret stores or in database settings that no app or API access can read, never in source code or app builds.',
      ],
    },
    {
      h: '10. Personal data breach',
      p: [
        'The Processor notifies the Controller without undue delay, and in any case within 48 hours, after becoming aware of a breach affecting Controller data, with what is known about its nature, the data and people affected, likely consequences and the measures taken. The Processor helps the Controller meet its duty to notify the Data Protection Authority and, where required, the people affected, within the periods the Act and its rules set.',
      ],
    },
    {
      h: '11. Return and deletion',
      li: [
        'The Controller can export all its data at any time, also after the subscription has ended.',
        'The Controller can delete all its Cloud data at any time from the account page. Live data and our own daily backup files of the guesthouse are deleted at once; copies inside our hosting provider\'s own backups disappear within 30 days.',
        'When the Cloud service ends, the Processor keeps the data readable and exportable for the Controller and deletes it after 12 months without a subscription, with prior notice by e-mail, unless the law requires longer storage.',
      ],
    },
    {
      h: '12. Audit and information',
      p: [
        'The Processor makes available the information needed to show compliance with this agreement, including its sub-processor contracts in summary and transfer assessments. Once a year, and after a breach, the Controller may carry out an audit itself or through an independent auditor bound by confidentiality, on reasonable notice and without disrupting the service.',
      ],
    },
    {
      h: '13. Liability, order of precedence, term and law',
      p: [
        'Liability: as in section 11 of the terms of use. The limits and exclusions there apply to this agreement as well, and nothing in this agreement limits liability that cannot be limited by law.',
        'Order of precedence: this agreement forms part of the terms of use (section 5 of the terms). On the processing of personal data, this agreement prevails over the terms; on everything else, the terms prevail.',
        'Term: this agreement applies from activation of the Cloud service until all Controller data has been deleted or returned under section 11.',
        'Law and courts: as in section 14 of the terms of use. This agreement is governed by the law of the Netherlands, and disputes that the parties cannot solve together are put before the competent court in the Netherlands. Mandatory rules that protect the Controller, including those of the Act that apply to the processing, continue to apply, and the Controller may bring a claim before the courts of the country where those rules allow it.',
      ],
    },
  ],
};
