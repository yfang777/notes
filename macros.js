export const macros = { '\\supp': '\\mathrm{Supp}' }
for (const name of 'rdeg ndeg AND OR PARITY nrk rrk srr rk PostR PostQ TIME NTIME SPACE NSPACE'.split(' ')) {
  macros['\\' + name] = '\\mathrm{' + name + '}'
}
for (const letter of 'APRCNFQ') {
  macros['\\' + letter + letter] = '\\mathbb{' + letter + '}'
}
