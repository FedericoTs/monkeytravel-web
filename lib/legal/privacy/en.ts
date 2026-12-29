import type { LegalText } from "../types";

export const privacyEn: LegalText = {
  title: "Privacy Policy",
  description: "Privacy Policy for MonkeyTravel — Learn how we collect, use, and protect your personal information.",
  sections: [
    {
      title: "1. Introduction",
      blocks: [
        'MonkeyTravel ("we," "our," or "us") is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our mobile application and website (collectively, the "Service").',
        "Please read this Privacy Policy carefully. By using the Service, you agree to the collection and use of information in accordance with this policy.",
      ],
    },
    {
      title: "2. Information We Collect",
      blocks: [
        { heading: "2.1 Personal Information" },
        "We may collect the following personal information:",
        {
          list: [
            "**Account Information:** Email address, name, and profile picture when you create an account",
            "**Travel Preferences:** Your travel style preferences, budget preferences, and destination interests based on your swipe interactions",
            "**Trip Data:** Destinations, dates, itineraries, and trip plans you create",
            "**Communication Data:** Messages and feedback you send to us",
            "**An Address You Give Us for a Plan:** If you ask us to email you a plan's link, or give your address on a shared trip, we use it to send that email and keep a record of the send, without creating an account",
            '**An Address You Give Us for Reminders:** If you also tick "remind me before the trip", we keep your address, your plan\'s link and when you ticked the box, with your consent, only to email you before that trip (a week before and the day before). Every one of those emails has a one-click unsubscribe',
          ],
        },
        { heading: "2.2 Automatically Collected Information" },
        {
          list: [
            "**Device Information:** Device type, operating system, unique device identifiers",
            "**Usage Data:** App features used, time spent, interactions with the Service",
            "**Location Data:** General location information to provide relevant travel recommendations (only with your consent)",
            "**Log Data:** IP address, browser type, access times, and referring URLs",
          ],
        },
      ],
    },
    {
      title: "3. How We Use Your Information",
      blocks: [
        "We use the collected information to:",
        {
          list: [
            "Provide, maintain, and improve our Service",
            "Generate personalized AI-powered travel itineraries",
            "Learn your travel preferences to provide better recommendations",
            "Enable collaborative trip planning features",
            "Email you about your trips and our Service, as described in section 3.1",
            "Respond to your comments, questions, and support requests",
            "Monitor and analyze usage patterns and trends",
            "Detect, prevent, and address technical issues and fraud",
          ],
        },
        { heading: "3.1 Emails We Send You" },
        {
          list: [
            "**About a trip you saved:** Reminders before it starts, and the plan for each day while you travel",
            "**After a trip, and news:** A question about how it went, ideas for the next one, a note if you signed up and haven't planned a trip yet, and occasional news about MonkeyTravel",
            "**From the people you travel with:** Votes and must-dos on your trips, and invitations someone sends to your address",
            "**Always sent:** Emails to sign in or manage your account, and the ones you ask for, like a plan's link",
          ],
        },
        "Apart from the ones that are always sent, every email has an unsubscribe link that works without signing in, and you can choose what you receive in your notification settings. The link in an invitation stops every trip invitation to that address. Unsubscribing takes effect right away.",
        "We don't track whether you open an email. A link to our site says which kind of email it came from, so we can count which ones are useful.",
      ],
    },
    {
      title: "4. Data Sharing and Disclosure",
      blocks: [
        "We may share your information in the following circumstances:",
        {
          list: [
            "**Service Providers:** Third-party vendors who assist in operating our Service (hosting, analytics, AI processing)",
            "**Collaborative Features:** With other users you choose to share trips with",
            "**Legal Requirements:** When required by law or to protect our rights",
            "**Business Transfers:** In connection with a merger, acquisition, or sale of assets",
          ],
        },
        "**We do not sell your personal information to third parties.**",
      ],
    },
    {
      title: "5. Cookies and Tracking Technologies",
      blocks: [
        'We use cookies and similar tracking technologies to collect and track information about your activity on our Service. You can manage your cookie preferences at any time through our cookie settings banner or by clicking "Cookie Settings" in the footer.',
        { heading: "Types of Cookies We Use:" },
        {
          list: [
            "**Essential Cookies:** Required for the Service to function (authentication, session management). These cannot be disabled.",
            "**Analytics Cookies:** Help us understand how visitors use our Service. Requires your consent.",
            "**Session Recording:** Records your browsing sessions to help us improve the user experience. AI tools may review recordings to help us find problems on the site. Requires your explicit consent.",
            "**Marketing Cookies:** Used for affiliate tracking and measuring marketing effectiveness. Requires your consent.",
          ],
        },
      ],
    },
    {
      title: "6. Third-Party Services",
      blocks: [
        "Our Service integrates with the following third-party services. Each service has its own privacy policy.",
        { heading: "6.1 Core Services" },
        {
          list: [
            "**Google (Gemini AI):** For generating personalized travel itineraries. [Privacy Policy](https://policies.google.com/privacy)",
            "**Supabase:** For authentication and data storage (hosted in the EU). [Privacy Policy](https://supabase.com/privacy)",
            "**Resend:** For sending the emails you ask for or receive from us. [Privacy Policy](https://resend.com/legal/privacy-policy)",
            "**Vercel:** For hosting and content delivery. [Privacy Policy](https://vercel.com/legal/privacy-policy)",
          ],
        },
        { heading: "6.2 Analytics and Error Tracking" },
        "These services require your consent (except essential error tracking):",
        {
          list: [
            "**PostHog:** Analytics, feature flags, and A/B testing. May include session replay if you consent. PostHog may use AI providers, including Google, to review recordings for us and to answer questions about analytics data. [Privacy Policy](https://posthog.com/privacy)",
            "**Google Analytics 4:** Website analytics and user behavior tracking. [Privacy Policy](https://policies.google.com/privacy)",
            "**Sentry:** Error tracking and performance monitoring. [Privacy Policy](https://sentry.io/privacy/)",
          ],
        },
        { heading: "6.3 Affiliate Partners" },
        {
          list: [
            "**Travelpayouts:** Travel affiliate program for flight and hotel recommendations. [Privacy Policy](https://www.travelpayouts.com/privacy)",
          ],
        },
      ],
    },
    {
      title: "7. Data Retention",
      blocks: [
        "We retain your personal information for as long as your account is active or as needed to provide you services. Specific retention periods:",
        {
          list: [
            "**Account Data:** Retained until you delete your account",
            "**Trip Data:** Retained until you delete your account or the specific trip",
            "**Reminder Addresses:** Deleted when your trip begins, or as soon as you unsubscribe",
            "**Analytics Data:** Anonymized after 26 months",
            "**Session Recordings:** Automatically deleted after 30 days",
            "**Error Logs:** Retained for 90 days for debugging purposes",
          ],
        },
        "You may request deletion of your account and associated data at any time through your profile settings or by contacting us at [privacy@monkeytravel.app](mailto:privacy@monkeytravel.app).",
      ],
    },
    {
      title: "8. Your Rights and Choices (GDPR)",
      blocks: [
        "Under the General Data Protection Regulation (GDPR) and similar laws, you have the following rights:",
        {
          list: [
            "**Access (Art. 15):** Request a copy of your personal data",
            "**Correction (Art. 16):** Request correction of inaccurate data",
            '**Deletion (Art. 17):** Request deletion of your personal data ("Right to be Forgotten")',
            "**Portability (Art. 20):** Export your data in a machine-readable format via your profile settings",
            "**Restrict Processing (Art. 18):** Request limitation of data processing",
            "**Object (Art. 21):** Object to processing based on legitimate interests",
            "**Withdraw Consent (Art. 7):** Withdraw consent at any time via cookie settings, or with the unsubscribe link in any email",
          ],
        },
        'To exercise these rights, use the "Export My Data" button in your profile settings, or contact us at [privacy@monkeytravel.app](mailto:privacy@monkeytravel.app). We will respond within 30 days.',
      ],
    },
    {
      title: "9. Data Security",
      blocks: [
        "We implement appropriate technical and organizational security measures to protect your personal information. However, no method of transmission over the Internet or electronic storage is 100% secure. While we strive to protect your data, we cannot guarantee absolute security.",
      ],
    },
    {
      title: "10. Children's Privacy",
      blocks: [
        "Our Service is not intended for children under 13 years of age. We do not knowingly collect personal information from children under 13. If you are a parent or guardian and believe your child has provided us with personal information, please contact us at [privacy@monkeytravel.app](mailto:privacy@monkeytravel.app), and we will delete such information.",
      ],
    },
    {
      title: "11. International Data Transfers",
      blocks: [
        "Your information may be transferred to and processed in countries other than your country of residence. These countries may have different data protection laws. By using our Service, you consent to the transfer of your information to these countries.",
      ],
    },
    {
      title: "12. Changes to This Privacy Policy",
      blocks: [
        'We may update this Privacy Policy from time to time. We will notify you of any changes by posting the new Privacy Policy on this page and updating the "Last updated" date. You are advised to review this Privacy Policy periodically for any changes.',
      ],
    },
    {
      title: "13. Contact Us",
      blocks: [
        "If you have any questions about this Privacy Policy or our data practices, please contact us:",
        {
          plain: true,
          list: ["**Email:** [privacy@monkeytravel.app](mailto:privacy@monkeytravel.app)", "**Website:** [monkeytravel.app](/)"],
        },
      ],
    },
  ],
};
