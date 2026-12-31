"""Independently reopen the review copy made by scripts/check-docx-review.mjs."""
import sys, zipfile
from docx import Document
from lxml import etree
source='test/fixtures/review-edits.docx'
out=sys.argv[1]
ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
with zipfile.ZipFile(source) as a,zipfile.ZipFile(out) as b:
    assert sorted(a.namelist())==sorted(b.namelist())
    assert [n for n in a.namelist() if a.read(n)!=b.read(n)]==['word/document.xml']
    for z,expected in [(a,2),(b,0)]:
        body=etree.fromstring(z.read('word/document.xml'))
        assert len(body.xpath('//w:ins|//w:del',namespaces=ns))==expected
before=Document(source); result=Document(out)
assert result.paragraphs[0].text==before.paragraphs[0].text=='Engineering review'
assert result.paragraphs[1].text=='The status is ready.' and result.paragraphs[1].runs[1].bold
print('PASS: python-docx reopened clean accepted prose with bold styling. Only word/document.xml changed.')
