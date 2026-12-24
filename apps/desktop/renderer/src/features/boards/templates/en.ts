import type { BoardTemplateId, BoardTemplateText } from './index.js';

export const EN: Readonly<Record<BoardTemplateId, BoardTemplateText>> = {
  flow: {
    name: 'Process',
    about: 'One thing from start to done: where it is decided and which way it goes',
    title: 'Expense claims',
    subtitle: 'From claim to payment within five working days',
    parts: [
      {
        kind: 'flow',
        title: 'Main process',
        direction: 'right',
        steps: [
          { id: 'a', text: 'Hand in the claim', role: 'start' },
          { id: 'b', text: 'Receipts complete?', role: 'decision' },
          { id: 'c', text: 'Add what is missing' },
          { id: 'd', text: 'Manager approves' },
          { id: 'e', text: 'Over $1,000?', role: 'decision' },
          { id: 'f', text: 'Head of department approves' },
          { id: 'g', text: 'Finance checks' },
          { id: 'h', text: 'Paid', role: 'end' },
        ],
        links: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'c', text: 'No' },
          { from: 'c', to: 'b' },
          { from: 'b', to: 'd', text: 'Yes' },
          { from: 'd', to: 'e' },
          { from: 'e', to: 'f', text: 'Yes' },
          { from: 'e', to: 'g', text: 'No' },
          { from: 'f', to: 'g' },
          { from: 'g', to: 'h' },
        ],
      },
      {
        kind: 'columns',
        title: 'Good to know',
        columns: [
          { name: 'What to bring', color: 'blue', notes: ['Receipts', 'Itinerary and payments'] },
          {
            name: 'How long',
            color: 'green',
            notes: ['One day per approval', 'Paid on Thursdays'],
          },
          {
            name: 'Why it comes back',
            color: 'red',
            notes: ['Wrong name', 'Over the limit, no reason'],
          },
        ],
      },
    ],
  },
  lanes: {
    name: 'Across teams',
    about: 'Several teams hand one thing on; whose step it is, at a glance',
    title: 'Launching a new product',
    subtitle: 'Whose step it is, and what goes to the next team',
    parts: [
      {
        kind: 'flow',
        title: 'Who does what',
        direction: 'right',
        steps: [
          { id: 'a', text: 'Ask for it', role: 'start', lane: 'Marketing' },
          { id: 'b', text: 'Look into it', lane: 'Product' },
          { id: 'c', text: 'Go ahead?', role: 'decision', lane: 'Product' },
          { id: 'd', text: 'Build and test', lane: 'Engineering' },
          { id: 'e', text: 'Accept', lane: 'Product' },
          { id: 'f', text: 'Prepare the launch', lane: 'Marketing' },
          { id: 'g', text: 'Train support', lane: 'Support' },
          { id: 'h', text: 'Launch', role: 'end', lane: 'Marketing' },
        ],
        links: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'c' },
          { from: 'c', to: 'd', text: 'Yes' },
          { from: 'd', to: 'e' },
          { from: 'e', to: 'f' },
          { from: 'e', to: 'g' },
          { from: 'f', to: 'h' },
          { from: 'g', to: 'h' },
        ],
      },
      {
        kind: 'table',
        title: 'Handing over',
        rows: [
          ['Step', 'Team', 'What is handed over', 'By'],
          ['Request', 'Marketing', 'What is needed', 'Week 1'],
          ['Build', 'Engineering', 'A version to test', 'Week 4'],
          ['Accept', 'Product', 'Test record', 'Week 5'],
          ['Launch', 'Marketing', 'Announcement', 'Week 6'],
        ],
      },
    ],
  },
  mindmap: {
    name: 'Mind map',
    about: 'One subject in several branches, to see all sides of it',
    title: 'Training this year',
    subtitle: 'Five sides to it; any branch can go on',
    parts: [
      {
        kind: 'mindmap',
        title: 'The whole picture',
        center: 'Training this year',
        branches: [
          {
            text: 'For whom',
            children: [{ text: 'New colleagues' }, { text: 'Team leads' }, { text: 'Specialists' }],
          },
          {
            text: 'What about',
            children: [
              { text: 'Skills', children: [{ text: 'Tools' }, { text: 'House rules' }] },
              { text: 'Working together' },
              { text: 'Running projects' },
            ],
          },
          {
            text: 'How',
            children: [{ text: 'In a room' }, { text: 'Online' }, { text: 'With a mentor' }],
          },
          {
            text: 'Did it help',
            children: [{ text: 'A short test' }, { text: 'Ask after 3 months' }],
          },
          { text: 'What it takes', children: [{ text: 'Trainers and rooms' }, { text: 'Budget' }] },
        ],
      },
    ],
  },
  ideas: {
    name: 'Brainstorm',
    about: 'Lay out every idea, sort them, then pick what to do',
    title: 'How to win customers back',
    subtitle: 'No judging at first; then sort; then pick three to try',
    parts: [
      {
        kind: 'notes',
        title: 'Every idea',
        notes: [
          'Birthday voucher',
          'A contact of their own',
          'Points for real things',
          'Members’ day each month',
          'Bring a friend, both gain',
          'Reminder before it runs out',
          'New things first for regulars',
          'Call three days after a repair',
        ],
      },
      {
        kind: 'columns',
        title: 'Sorted',
        columns: [
          { name: 'Savings', color: 'orange', notes: ['Birthday voucher', 'Members’ day'] },
          { name: 'Service', color: 'blue', notes: ['A contact of their own', 'Follow-up call'] },
          { name: 'Taking part', color: 'purple', notes: ['First to try', 'Bring a friend'] },
        ],
      },
      {
        kind: 'matrix',
        title: 'What first',
        across: { name: 'Effort', low: 'Little', high: 'Much' },
        up: { name: 'Effect', low: 'Small', high: 'Large' },
        quarters: ['Do now', 'Plan', 'On the side', 'Leave for now'],
        notes: [
          { text: 'Reminder', in: 1 },
          { text: 'Follow-up call', in: 1 },
          { text: 'Members’ day', in: 2 },
          { text: 'Birthday voucher', in: 3 },
          { text: 'Points for things', in: 4 },
        ],
      },
    ],
  },
  retro: {
    name: 'Retrospective',
    about: 'What went well, what did not, and what to change',
    title: 'Looking back on the second quarter',
    subtitle: 'Two or three notes each, about things and not people',
    parts: [
      {
        kind: 'columns',
        title: 'The board',
        columns: [
          {
            name: 'Went well',
            color: 'green',
            notes: ['Review a week earlier', 'Short daily meeting', 'Main paths were tested'],
          },
          {
            name: 'Did not',
            color: 'red',
            notes: [
              'Plan changed twice',
              'Too little time to connect',
              'Missing setting on the night',
            ],
          },
          {
            name: 'Next time',
            color: 'blue',
            notes: ['Weigh every late change', 'A full week to connect'],
          },
          { name: 'Thanks to', color: 'yellow', notes: ['Support, for the questions list'] },
        ],
      },
      {
        kind: 'table',
        title: 'To do',
        rows: [
          ['What', 'Who', 'By'],
          ['Write down how changes are decided', 'Open', 'July 5'],
          ['Checklist for the launch', 'Open', 'July 10'],
        ],
      },
    ],
  },
  roadmap: {
    name: 'Roadmap',
    about: 'Stages and milestones over time: who does what, and when',
    title: 'Opening a new shop',
    subtitle: 'Four months, from the place to the opening',
    parts: [
      {
        kind: 'timeline',
        title: 'Milestones',
        items: [
          { when: 'Early March', text: 'Place found', about: 'Lease signed' },
          { when: 'Early April', text: 'Design done', about: 'Fire safety approved' },
          { when: 'Mid May', text: 'Fitted out', about: 'Equipment in' },
          { when: 'Early June', text: 'Trial week', about: 'Listen to guests' },
          { when: 'Late June', text: 'Opening', about: 'Three days of events' },
        ],
      },
      {
        kind: 'grid',
        title: 'Who does what',
        columns: ['March', 'April', 'May', 'June'],
        rows: [
          {
            name: 'Place',
            color: 'blue',
            cells: ['Compare three', 'Plans', 'Building', 'Sign-off'],
          },
          {
            name: 'People',
            color: 'green',
            cells: ['', 'Post the jobs', 'Interviews', 'Training'],
          },
          { name: 'Buying', color: 'orange', cells: ['', 'Quotes', 'Order', 'First stock'] },
          { name: 'Marketing', color: 'purple', cells: ['', '', 'Teasers', 'Opening days'] },
        ],
      },
    ],
  },
  matrix: {
    name: 'Matrix',
    about: 'Sort things into four by two measures, and settle the order',
    title: 'This quarter in order',
    subtitle: 'By what matters and what is urgent',
    parts: [
      {
        kind: 'matrix',
        title: 'Important and urgent',
        across: { name: 'Urgent', low: 'Can wait', high: 'Now' },
        up: { name: 'Important', low: 'Less', high: 'Very' },
        quarters: ['Plan it', 'Do it now', 'If there is time', 'Hand it on'],
        notes: [
          { text: 'List the key customers', in: 1 },
          { text: 'Material for newcomers', in: 1 },
          { text: 'Answer the complaint', in: 2 },
          { text: 'Tax papers', in: 2 },
          { text: 'Sort old files', in: 3 },
          { text: 'Book rooms', in: 4 },
          { text: 'Daily figures', in: 4 },
        ],
      },
      {
        kind: 'columns',
        title: 'What next',
        columns: [
          { name: 'This week', color: 'red', notes: ['Complaint', 'Tax papers'] },
          { name: 'This month', color: 'blue', notes: ['Key customers', 'First draft'] },
          { name: 'No longer', color: 'gray', notes: ['The second daily report'] },
        ],
      },
    ],
  },
  org: {
    name: 'Org chart',
    about: 'Teams and roles, and who reports to whom',
    title: 'Our organization',
    subtitle: 'Sample teams; put your own in their place',
    parts: [
      {
        kind: 'tree',
        title: 'Chart',
        root: {
          text: 'Managing director',
          children: [
            { text: 'Marketing', children: [{ text: 'Brand' }, { text: 'Sales channels' }] },
            {
              text: 'Product and engineering',
              children: [{ text: 'Product' }, { text: 'Development' }, { text: 'Testing' }],
            },
            { text: 'Operations', children: [{ text: 'Support' }, { text: 'Warehouse' }] },
            { text: 'Office', children: [{ text: 'People' }, { text: 'Finance' }] },
          ],
        },
      },
    ],
  },
};
