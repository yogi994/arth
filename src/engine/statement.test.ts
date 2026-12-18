import { describe, expect, it } from 'vitest'
import { PAGE_BREAK, categorize, detectAccountNo, itemsToRows, parseAmount, parseCsv, parseDate, parseRows, summarize } from './statement'
import type { TextItem } from './statement'

describe('parsers', () => {
  it('parses Indian date formats', () => {
    expect(parseDate('05/04/2026')).toBe('2026-04-05')
    expect(parseDate('05-04-26')).toBe('2026-04-05')
    expect(parseDate('05-Apr-2026')).toBe('2026-04-05')
    expect(parseDate('5 Apr 26')).toBe('2026-04-05')
    expect(parseDate('2026-04-05')).toBe('2026-04-05')
    expect(parseDate(46117)).toBe('2026-04-05') // Excel serial
    expect(parseDate('Opening Balance')).toBeNull()
  })
  it('parses amounts', () => {
    expect(parseAmount('1,23,456.78')).toEqual({ value: 123456.78, sign: undefined })
    expect(parseAmount('500.00 Cr')).toEqual({ value: 500, sign: 1 })
    expect(parseAmount('200 DR')).toEqual({ value: 200, sign: -1 })
    expect(parseAmount('(200)')).toEqual({ value: 200, sign: -1 })
    expect(parseAmount('₹ 1,000')).toEqual({ value: 1000, sign: undefined })
    expect(parseAmount('UPI-123')).toBeNull()
    expect(parseAmount('')).toBeNull()
  })
  it('parses quoted CSV', () => {
    expect(parseCsv('a,"b, c","d ""q"""\r\n1,2,3')).toEqual([['a', 'b, c', 'd "q"'], ['1', '2', '3']])
  })
})

describe('categorize', () => {
  it.each([
    ['NEFT CR-ACME TECHNOLOGIES PVT LTD-SALARY APR 2026', 120000, 'salary'],
    ['UPI-SWIGGY-swiggy@icici-ORDER', -450, 'food'],
    ['UPI-BLINKIT-blinkit@hdfc', -1200, 'groceries'],
    ['ACH D- HDFC BANK LTD-HOME LOAN EMI', -25000, 'emi'],
    ['BSE LTD SIP 1234', -5000, 'investment'],
    ['ATM WDL NFS CASH', -3000, 'cash'],
    ['BESCOM ELECTRICITY BILL', -1800, 'utilities'],
    ['CREDIT INTEREST', 312, 'interest'],
    ['UPI-RAHUL SHARMA-rahul@okaxis', -2000, 'transfer_out'],
    ['UPI-PRIYA-priya@ybl', 2000, 'transfer_in'],
    ['AMAZON REFUND', 999, 'refund'],
    ['CRED CLUB CREDIT CARD BILL', -15000, 'credit_card'],
  ] as const)('%s → %s', (desc, amt, cat) => expect(categorize(desc, amt)).toBe(cat))
})

describe('parseRows', () => {
  it('reads HDFC-style debit/credit columns with wrapped narration', () => {
    const rows = parseCsv(
      `HDFC BANK Ltd. Statement of account
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/04/26,NEFT CR-ACME TECH-SALARY APR,N123,01/04/26,,"1,20,000.00","1,70,000.00"
03/04/26,UPI-SWIGGY-swiggy@icici,4567,03/04/26,450.00,,"1,69,550.00"
,ORDER 998877,,,,,
05/04/26,ACH D- HDFC BANK-HOME LOAN EMI,0,05/04/26,"25,000.00",,"1,44,550.00"
STATEMENT SUMMARY,,,,,,`)
    const p = parseRows(rows, 'HDFC')
    expect(p.bank).toBe('HDFC Bank')
    expect(p.txns.map(t => t.amount)).toEqual([120000, -450, -25000])
    expect(p.txns[1].desc).toBe('UPI-SWIGGY-swiggy@icici ORDER 998877')
    expect(p.txns.map(t => t.category)).toEqual(['salary', 'food', 'emi'])
    expect(p.closing).toEqual({ date: '2026-04-05', balance: 144550 })
    expect(p.txns[2].desc).toBe('ACH D- HDFC BANK-HOME LOAN EMI')
  })

  it('reads SBI-style text dates and Debit/Credit headers', () => {
    const rows = [
      ['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Debit', 'Credit', 'Balance'],
      ['1 Apr 2026', '1 Apr 2026', 'BY TRANSFER-NEFT SALARY', '', '', '80,000.00', '90,000.00'],
      ['2 Apr 2026', '2 Apr 2026', 'TO TRANSFER-UPI/DR/BIGBASKET', '', '2,100.00', '', '87,900.00'],
    ]
    const p = parseRows(rows)
    expect(p.txns.map(t => [t.date, t.amount])).toEqual([['2026-04-01', 80000], ['2026-04-02', -2100]])
  })

  it('reads single Amount + Dr/Cr column (Kotak-style), newest first', () => {
    const rows = [
      ['Sl. No.', 'Date', 'Description', 'Chq / Ref number', 'Amount', 'Dr / Cr', 'Balance', 'Dr / Cr'],
      ['2', '10-04-2026', 'UPI/ZOMATO', '', '600.00', 'DR', '9,400.00', 'CR'],
      ['1', '01-04-2026', 'SALARY', '', '10,000.00', 'CR', '10,000.00', 'CR'],
    ]
    const p = parseRows(rows)
    expect(p.txns.map(t => t.amount)).toEqual([10000, -600])
    expect(p.closing?.balance).toBe(9400)
  })

  it('infers sign from the running balance when amounts are unsigned', () => {
    const rows = [
      ['Date', 'Particulars', 'Amount', 'Balance'],
      ['01/04/2026', 'Opening', '1000', '1000'],
      ['02/04/2026', 'UPI/SWIGGY', '200', '800'],
      ['03/04/2026', 'NEFT CREDIT', '500', '1300'],
    ]
    expect(parseRows(rows).txns.map(t => t.amount)).toEqual([-200, 500]) // first row has no prior balance
  })

  it('reports a missing table', () => {
    expect(parseRows([['hello'], ['world']]).warnings[0]).toMatch(/Could not find/)
  })
})

describe('itemsToRows (PDF)', () => {
  it('aligns right-aligned amounts under their headers', () => {
    const it = (str: string, x: number, y: number, w = str.length * 5): TextItem => ({ str, x, y, w, page: 1 })
    const items = [
      it('ICICI Bank', 20, 800),
      it('Date', 20, 700), it('Particulars', 90, 700), it('Withdrawals', 300, 700), it('Deposits', 380, 700), it('Balance', 450, 700),
      it('01-04-2026', 20, 680), it('SALARY ACME', 90, 680), it('50,000.00', 375, 680), it('60,000.00', 445, 680),
      it('02-04-2026', 20, 665), it('UPI/SWIGGY', 90, 665), it('300.00', 310, 665), it('59,700.00', 445, 665),
    ]
    const p = parseRows(itemsToRows(items))
    expect(p.bank).toBe('ICICI Bank')
    expect(p.txns.map(t => t.amount)).toEqual([50000, -300])
  })

  it('snaps short right-aligned numbers that fall between headers', () => {
    const it = (str: string, x1: number, y: number): TextItem => ({ str, x: x1 - str.length * 5, y, w: str.length * 5, page: 1 })
    const items = [
      it('Date', 40, 700), it('Narration', 160, 700), it('Withdrawal', 300, 700), it('Deposit', 380, 700), it('Balance', 470, 700),
      it('01-04-2026', 70, 680), it('SALARY ACME', 160, 680), it('50,000.00', 400, 680), it('60,000.00', 500, 680),
      it('02-04-2026', 70, 670), it('UPI/SWIGGY', 160, 670), it('300.00', 320, 670), it('59,700.00', 500, 670),
      it('03-04-2026', 70, 660), it('NEFT REFUND', 160, 660), it('1,000.00', 400, 660), it('60,700.00', 500, 660),
      it('04-04-2026', 70, 650), it('INTEREST', 160, 650), it('12.00', 400, 650), it('60,712.00', 500, 650), // 385–400 overlaps no header
    ]
    expect(parseRows(itemsToRows(items)).txns.map(t => t.amount)).toEqual([50000, -300, 1000, 12])
  })
  it('reads every page of an HDFC-style statement, past page footers and repeated headers', () => {
    const it = (str: string, x: number, y: number, page: number): TextItem => ({ str, x, y, w: str.length * 5, page })
    const head = (pg: number, y: number) => [it('Date', 20, y, pg), it('Narration', 80, y, pg), it('Chq./Ref.No.', 260, y, pg), it('Value Dt', 330, y, pg),
      it('Withdrawal Amt.', 380, y, pg), it('Deposit Amt.', 470, y, pg), it('Closing Balance', 550, y, pg)]
    const row = (pg: number, y: number, d: string, n: string, w: string, c: string, b: string) => [it(d, 20, y, pg), it(n, 80, y, pg),
      ...(w ? [it(w, 380, y, pg)] : []), ...(c ? [it(c, 470, y, pg)] : []), it(b, 550, y, pg)]
    const footer = (pg: number) => [it('HDFC BANK LIMITED', 20, 60, pg), it('*Closing balance includes funds earmarked for hold and uncleared funds', 20, 50, pg),
      it('Contents of this statement will be considered correct if no error is reported within 30 days of receipt of statement.', 20, 40, pg)]
    const items = [
      it('HDFC BANK Ltd.', 20, 820, 1), it('Account No : 50100012345170', 300, 800, 1), ...head(1, 700),
      ...row(1, 680, '01/11/26', 'SALARY ACME CORP', '', '1,50,000.00', '1,60,000.00'),
      ...row(1, 660, '02/11/26', 'UPI-SWIGGY-SWIGGY@ICICI', '400.00', '', '1,59,600.00'), it('ORDER 12345', 80, 650, 1),
      ...footer(1),
      it('Page No .: 2', 450, 820, 2), it('Statement of account', 20, 800, 2), it('MR YOGESH', 20, 790, 2), it('A/C Open Date : 12/03/2015', 300, 780, 2), ...head(2, 700),
      ...row(2, 680, '05/11/26', 'ACH D- HDFC HOME LOAN EMI', '45,000.00', '', '1,14,600.00'),
      ...row(2, 660, '10/11/26', 'UPI-BLINKIT-BLINKIT@HDFC', '1,200.00', '', '1,13,400.00'),
      ...footer(2),
      it('Page No .: 3', 450, 820, 3), ...head(3, 700),
      ...row(3, 680, '28/11/26', 'NEFT CR-INTEREST', '', '12.00', '1,13,412.00'),
      it('STATEMENT SUMMARY :-', 20, 640, 3), it('Opening Balance', 20, 620, 3), it('10,000.00', 20, 600, 3),
      ...footer(3),
    ]
    const p = parseRows(itemsToRows(items))
    expect(p.txns.map(t => t.amount)).toEqual([150000, -400, -45000, -1200, 12])
    expect(p.txns[1].desc).toBe('UPI-SWIGGY-SWIGGY@ICICI ORDER 12345')
    expect(p.txns.every(t => !/BANK LIMITED|Closing balance|Page No|YOGESH/i.test(t.desc))).toBe(true)
    expect(p.closing).toEqual({ date: '2026-11-28', balance: 113412 })
  })
})

describe('summarize', () => {
  it('averages by month and finds recurring debits', () => {
    const mk = (date: string, desc: string, amount: number) => ({ id: date + desc, date, desc, amount, category: categorize(desc, amount), account: 'A' })
    const txns = [
      mk('2026-01-01', 'SALARY ACME', 100000), mk('2026-02-01', 'SALARY ACME', 100000), mk('2026-03-01', 'SALARY ACME', 100000),
      mk('2026-01-05', 'ACH D- BAJAJ FIN EMI 001', -10000), mk('2026-02-05', 'ACH D- BAJAJ FIN EMI 002', -10000), mk('2026-03-05', 'ACH D- BAJAJ FIN EMI 003', -10000),
      mk('2026-01-10', 'NOBROKER RENT', -20000), mk('2026-02-10', 'NOBROKER RENT', -20000), mk('2026-03-10', 'NOBROKER RENT', -20000),
      mk('2026-03-31', 'SWIGGY', -3000),
    ]
    const s = summarize(txns)!
    expect(s.months).toBeCloseTo(3, 0)
    expect(s.monthlyIncome).toBeCloseTo(100000, -4)
    expect(s.emi).toBeCloseTo(10000, -3)
    expect(s.recurring.map(r => r.category)).toEqual(['rent', 'emi'])
  })
})

describe('detectAccountNo', () => {
  it('finds masked and plain account numbers', () => {
    expect(detectAccountNo('Account No : 50100123456789 Branch: MG Road')).toBe('6789')
    expect(detectAccountNo('A/C No. XXXXXXXX4321 Statement period')).toBe('4321')
    expect(detectAccountNo('Account Number 1234 XXXX XXXX 5678')).toBe('5678')
    expect(detectAccountNo('Acct # ****9012')).toBe('9012')
  })
  it('returns null when there is no account label', () => {
    expect(detectAccountNo('Statement of transactions 01/04/2026 to 30/04/2026')).toBeNull()
  })
})

describe('HSBC and header-less downloads', () => {
  it('reads compact HSBC dates', () => {
    expect(parseDate('01NOV26')).toBe('2026-11-01')
    expect(parseDate('01Nov2026')).toBe('2026-11-01')
    expect(parseDate('01-Nov-2026')).toBe('2026-11-01')
  })

  it('reads an HSBC statement and takes the bank from the page top, not a narration', () => {
    const rows = [
      ['The Hongkong and Shanghai Banking Corporation Limited'], ['HSBC Premier Savings Account', 'Account number 123-456789-006'],
      ['Date', 'Transaction Details', 'Deposits', 'Withdrawals', 'Balance'],
      ['01NOV26', 'NEFT CR-HDFC0000001-HDFC BANK LTD-SELF', '20,000.00', '', '1,20,000.00'],
      ['03NOV26', 'UPI-ZEPTO-zepto@ybl', '', '650.00', '1,19,350.00'],
    ]
    const p = parseRows(rows)
    expect(p.bank).toBe('HSBC')
    expect(p.accountNo).toBe('9006')
    expect(p.txns.map(t => [t.date, t.amount])).toEqual([['2026-11-01', 20000], ['2026-11-03', -650]])
  })

  it('works out the columns of a CSV with no header row', () => {
    const p = parseRows(parseCsv('05/11/2026,"UPI-SWIGGY-swiggy@icici",-400.00,99600.00\n01/11/2026,"NEFT CR-ICIC0000104-ACME TECHNOLOGIES PVT LTD",150000.00,100000.00\n07/11/2026,"ATM CASH WDL",-2000.00,97600.00'))
    expect(p.txns.map(t => [t.date, t.amount, t.balance])).toEqual([
      ['2026-11-05', -400, 99600], ['2026-11-01', 150000, 100000], ['2026-11-07', -2000, 97600],
    ])
  })
})


describe('statements with no readable header (OCR)', () => {
  const rows = [
    ['HSBC'], ['Account Number', '123-456789-006'], ['[garbled table header]'],
    ['BALANCE BROUGHT FORWARD', '1,000.00'],
    ['02Nov2026', 'TRANSFER FROM'], ['ACME TECHNOLOGIES PVT LTD'], ['SALARY NOV', '1,50,000.00', '1,51,000.00'],
    ['04Nov2026', 'NEFT TO HDFC BANK UPI SWIGGY'], ['2026/11/04 123456 ref', '400.00', '1,50,600.00'],  // a ref that looks like a date mid-block
    ['UPI ZEPTO'], ['ref 99', '600.00', '1,50,000.00'],                                  // second txn under the same date
    [PAGE_BREAK], ['HSBC'], ['Page 2'],
    ['|07Nov2026', 'ATM WDL'], ['2,000.00', '1,48,000.00'],
    ['08Nov2026', 'UPI BLINKIT'], ['1,234.00', '1,47,000.00'],                           // misread: 1,000 off
    ['09Nov2026', 'UPI AMAZON'], ['500.00', '1,46,500.00'],
    ['CLOSING BALANCE', '1,46,500.00'],
  ]

  it('signs each row from the running balance and leaves out rows that do not add up', () => {
    const p = parseRows(rows)
    expect(p.bank).toBe('HSBC')
    expect(p.accountNo).toBe('9006')
    expect(p.txns.map(t => [t.date, t.amount])).toEqual([
      ['2026-11-02', 150000], ['2026-11-04', -400], ['2026-11-04', -600], ['2026-11-07', -2000], ['2026-11-09', -500],
    ])
    expect(p.txns[0].desc).toBe('TRANSFER FROM ACME TECHNOLOGIES PVT LTD SALARY NOV')
    expect(p.txns[2].desc).toBe('UPI ZEPTO ref 99')
    expect(p.txns[1].desc).toMatch(/^NEFT TO HDFC BANK/)
    expect(p.warnings[0]).toMatch(/^1 transaction didn't add up/)
    expect(p.closing).toEqual({ date: '2026-11-09', balance: 146500 })
  })
})

describe('HDFC page furniture and fee keywords', () => {
  it('keeps the GSTN footer out of narrations and does not file names containing "amc" as fees', () => {
    const rows = [
      ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      ['01/09/26', 'UPI-RAMESH RAMCHANDER', '0000123', '01/09/26', '1,000.00', '', '9,000.00'],
      ['', 'this statement.', '', '', '', '', ''],
      ['', 'State account branch GSTN:06AAACH0000H1Z4', '', '', '', '', ''],
      ['02/09/26', 'GST CHARGES', '0000124', '02/09/26', '18.00', '', '8,982.00'],
    ]
    const r = parseRows(rows)
    expect(r.txns[0].desc).toBe('UPI-RAMESH RAMCHANDER')
    expect(r.txns[0].category).not.toBe('fees')
    expect(r.txns[1].category).toBe('fees')
  })
})
