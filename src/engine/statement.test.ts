import { describe, expect, it } from 'vitest'
import { categorize, detectAccountNo, itemsToRows, parseAmount, parseCsv, parseDate, parseRows, summarize } from './statement'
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
