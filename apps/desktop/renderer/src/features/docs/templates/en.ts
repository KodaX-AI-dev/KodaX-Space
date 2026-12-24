import type { DocTemplateTexts } from './index.js';

export const EN: DocTemplateTexts = {
  report: {
    name: 'Work report',
    about: 'For the people above: results first, then why, then what is next',
    markdown: `# Marketing report, third quarter
{small} Marketing · October 12, 2026 · For the management meeting
> [!INFO] Revenue is 2.2% above target, thanks to online sales. Stores have been falling for two quarters, and we need to know why before the year ends.
## Results
Revenue came to **27.6 million**, 0.6 million above target and 6.2% above the second quarter. Online sales are close to those of the stores for the first time.
| Channel | Q2 (million) | Q3 (million) | Change |
| --- | ---: | ---: | ---: |
| Stores | 13.0 | 12.5 | −4.3% |
| Online | 8.4 | 10.2 | **+21.0%** |
| Business customers | 4.6 | 5.0 | +8.8% |

\`\`\`chart
{"chart":"bar","categories":["July","August","September"],"series":[{"name":"Stores","values":[4.1,4.0,4.4]},{"name":"Online","values":[2.9,3.3,4.0]}],"caption":"Monthly revenue of the two main channels (million)"}
\`\`\`
## What went well and what did not
- **Members bring members**: 1,900 more new members a month since all stores joined in August
- **Live shopping is steady**: three shows a week, 34% of online revenue
- **Visitors have not come back to the stores**: three of them are 11% below last year, for reasons we do not know yet
## Three things for the fourth quarter
1. Put more of the budget online: 400,000 first, with a look at the results at the end of November
2. Find out why stores are falling, with an answer by the end of October
3. Get ready for the holidays, gift boxes above all
## What we need
Approval of 400,000 more for online advertising, and two people from operations for two weeks of store visits.`,
  },
  proposal: {
    name: 'Project proposal',
    about: 'Why, what, how much, and how to tell that it worked',
    markdown: `# A simpler app for members
{small} Product · November 2026 · First draft
## In one sentence
In two months, members will order in three steps instead of seven, so that 38% of them come back every month rather than 31%.
## Why now
- Six in ten members leave without ordering, most of them while choosing a size
- Support answers about 120 questions a week on how to use a voucher
- A new product comes out in the first quarter, and this has to be there before it
## What it is, and what it is not
| It is | It is not |
| --- | --- |
| The last order on the first screen | New rules for member levels |
| The best voucher used by itself | A community with reviews |
| Three steps to an order | A new order system behind it |

## Steps
| When | What is done | Who | State |
| --- | --- | --- | --- |
| Weeks 1–2 | Walk through today's app, settle the three steps | Product | ==In progress=={blue} |
| Weeks 3–6 | Build it, with 20 members trying it every week | Engineering | ==Not started=={gray} |
| Week 7 | Open it to one member in ten | Operations | ==Not started=={gray} |
| Week 8 | Look at the numbers, decide on everyone | All | ==Not started=={gray} |

## Budget
**460,000** in all: 320,000 for engineering, 60,000 for design, 30,000 for testers, 50,000 kept aside.
## How we will know
- [ ] Finished orders rise from 40% to 55%
- [ ] Members coming back rise from 31% to 38%
- [ ] Half as many questions about vouchers
## Risks
> [!WARNING] The greatest risk is that the interfaces take longer. If they do not work together by the end of week 4, vouchers go out first and the three steps follow in January.`,
  },
  minutes: {
    name: 'Meeting minutes',
    about: 'What was decided, who does it, and by when',
    markdown: `# Launch preparation, minutes
{small} November 6, 2026, 2:00–3:10 pm · Third floor · Notes by the office
{small} Present: marketing, product, supply, store operations
## Decided
1. The launch is on **January 8**, in stores and online on the same day
2. 6,000 pieces in the first batch, half for stores and half for online
3. No discount on the day; a member who brings a new one gets a cup for both
## To do
| What | Who | By | State |
| --- | --- | --- | --- |
| Final packaging | Product | November 15 | ==In progress=={blue} |
| Plan for the first batch | Supply | November 20 | ==At risk=={red} |
| Training for the stores | Store operations | December 10 | ==Not started=={gray} |
| Texts and photos | Marketing | December 15 | ==Not started=={gray} |

## Talked about, not decided
- An edition with a partner: marketing brings two candidates next week
- The cost of cooling: supply works it out before we decide on the western stores
## Next meeting
November 20, 2:00 pm, on the final packaging and the plan for the first batch.`,
  },
  notice: {
    name: 'Notice',
    about: 'A formal notice, set the way official papers are',
    markdown: `# Notice on opening hours over the New Year
To all stores and departments:
To look after our customers and our people over the holidays, opening hours and duties are changed as follows.
## 1. Opening hours
From January 1 to 3, 2027, all stores are open from 9 am to 9 pm. Usual hours apply again from January 4.
## 2. Duties
A manager or deputy manager is present in every store on every day. Please send your schedule to store operations by December 25.
## 3. Please note
(1) Put the new hours up at the entrance three days ahead.
(2) Have supplies for three days; there is no delivery on January 1.
(3) In an emergency, look after people first, then call the number on duty.

{right} Island Coffee Ltd.
{right} December 20, 2026`,
  },
  contract: {
    name: 'Agreement',
    about: 'Rights, fees and terms, clause by clause',
    markdown: `# Marketing services agreement
{small} Agreement no. [待补: number]
Client: [待补: full company name]
Provider: [待补: full company name]
The parties agree on marketing services as follows.
## 1. Services
1. The Provider supplies texts, photographs and media placement for the launch of the Client's new product.
2. What is delivered, how much of it and when is set out in Annex 1.
## 2. Term
This agreement runs from [待补: date] to [待补: date]. The parties may agree in writing to extend it within the last thirty days.
## 3. Fees and payment
| Stage | Share | Due |
| --- | ---: | --- |
| On signing | 30% | Within 10 working days of the invoice |
| Halfway | 40% | Within 10 working days of written approval |
| On completion | 30% | Within 10 working days of acceptance |

## 4. Duties
1. The Client supplies product information in time and warrants that it is accurate and lawful.
2. The Provider delivers on time and as agreed, and does not subcontract without written consent.
## 5. Ownership and confidentiality
1. The results belong to the Client once all fees are paid.
2. Each party keeps the other's business information confidential, for two years after this agreement ends.
## 6. Breach
If a party is more than fifteen days late, the other may end this agreement in writing and claim its actual losses.
## 7. Disputes
The parties first try to settle a dispute between themselves. Failing that, the courts of [待补: place] decide.

Client (signature):　　　　　　　　　　Provider (signature):
Date:　　　　　　　　　　　　　　　　　Date:
> [!WARNING] A sample structure, not legal advice. Have it reviewed before it is signed.`,
  },
  research: {
    name: 'Research report',
    about: 'Question, method, findings and advice, each with its evidence',
    markdown: `# Why young people no longer sit in coffee shops
{small} User research · September 2026 · 24 interviews, 1,186 answers
[[toc]]
## The short answer
They drink as much coffee as before, but no longer pay for a seat. Those who stay want quiet, a socket, and nobody hurrying them.
## What we did
- Talked for an hour each with 24 regulars aged 22 to 32, in three cities
- Collected 1,186 answers online and left out 94 that came too quickly
- Watched six shops for two days each and noted how long people stay
## Findings
### Taking it away is the rule
For seven in ten, coffee is a stop on the way.
\`\`\`chart
{"chart":"donut","categories":["Taken away","Delivered","Drunk there","Stayed a while"],"series":[{"name":"Share","values":[41,29,18,12]}],"caption":"How they had their last coffee (%, n = 1,092)"}
\`\`\`
### What those who stay care about
| Reason | Named by |
| --- | ---: |
| Quiet enough to work | 63% |
| Sockets and good internet | 58% |
| Not being hurried | 47% |
| A nice interior | 16% |

> “I am not there for the coffee. I am there to borrow a table.”
## Advice
1. Turn the two office shops over to take-away, with 40% fewer seats
2. Try quiet hours in one shop, on working days from 2 to 6 pm
3. Spend on sockets and sound first, on looks later
## What this does not answer
Our sample is from large cities. Smaller ones need a study of their own.`,
  },
  plan: {
    name: 'Event plan',
    about: 'Goals, schedule, duties and budget in one place',
    markdown: `# Members' day, autumn
{small} Operations · Saturday, October 18
## Goals
**2,000 members** in the shop, 600 new ones, and sales of 180,000 on the day.
## The day
| Time | What | Who |
| --- | --- | --- |
| 9:00 | All set, everyone there | Site team |
| 10:00 | Doors open, a cup for the first 100 | Welcome team |
| 14:00 | Brewing class, three times for 12 people | Baristas |
| 17:00 | Prize draw | Host |
| 19:00 | Closing, count what is left | Site team |

## Before the day
- [x] Place and power confirmed
- [x] Main visual approved
- [ ] Gifts delivered and checked
- [ ] Helpers trained
- [ ] A plan for rain
## Budget
| Item | Amount |
| --- | ---: |
| Gifts | 24,000 |
| Materials and building | 18,500 |
| People | 9,600 |
| Kept aside | 5,000 |
| **Total** | **57,100** |

> [!TIP] The person in charge on site decides about the money kept aside, and tells the group about anything above 1,000.
## Afterwards
Thanks and photos within three days, a review within a week. The number to look at is how many new members come a second time.`,
  },
  guide: {
    name: 'Handbook',
    about: 'Teaches step by step, with common questions at the end',
    markdown: `# Opening the shop, a handbook
{small} For all shops · Third edition · August 2026
[[toc]]
## Before you begin
Two people, 40 minutes ahead. Read the handover book, then go through these steps.
## Five steps
1. **Switch on**: main power first, then the coffee machine, which warms up for 25 minutes
2. **Check supplies**: milk, beans and lids against the list; report what is missing at once
3. **Set the grinder**: two cups in a row have to take 25 to 30 seconds
4. **Lay out the counter**: pastries are out by 9:00, with their prices facing the door
5. **Open**: check each other's work, then turn the sign
> [!WARNING] Serve nothing before the machine is warm. If the pressure stays below 9 bar, call the equipment team and do not open it yourself.
## Checklist
- [ ] The fridge is between 2 and 5 °C
- [ ] The till is online, with 500 in change
- [ ] The floor is dry and the mats are in place
## Common questions
### No water comes out of the machine
Look at the tank and the valve. If both are fine, restart it once; if that does not help, report it.
### The till is offline
Use the spare hotspot; its password is on the first page of the handover book. The day's orders are sent once the connection is back.`,
  },
};
