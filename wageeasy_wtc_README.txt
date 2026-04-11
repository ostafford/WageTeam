WageEasy WTC template notes

This WTC file is XML with this structure:

TimeCards (Version="2.3")
  TimeCard
    TimeCardNo
    EmployeeName
    Shift
      ShiftHours
        StartTime
        FinishTime
        Department
        Job
      ShiftHours ...
    Shift ...
    TotalHours

CSV layout to mirror that structure:
- One CSV row = one ShiftHours block
- TimeCardNo + EmployeeName identify the employee card
- ShiftNumber groups rows into each <Shift>
- SegmentNumber controls the order of each <ShiftHours> inside that shift
- StartTime / FinishTime must be ISO format: YYYY-MM-DDTHH:MM:SS
- Department is required in the sample file
- Job can be blank
- TotalHours is NOT needed in the CSV; WageTeam (and WageEasy) derive total hours from the segments

Example:
TimeCardNo,EmployeeName,ShiftNumber,SegmentNumber,StartTime,FinishTime,Department,Job
614,Akira Kotagama,1,1,2026-03-19T21:00:00,2026-03-19T22:53:00,11,
614,Akira Kotagama,1,2,2026-03-19T23:23:00,2026-03-20T01:15:00,11,

Files included:
- wtc_flattened_from_sample.csv -> your uploaded WTC flattened to CSV
- wageeasy_wtc_template.csv -> blank template
- wageeasy_wtc_template_example.csv -> sample rows

How to produce WTC/XML from Connecteam exports in this repository:
- Python: src/wage_team/convert.py (convert_file) and wage_team.cli — see README.md
- Browser (TypeScript): web/src/lib/convert.ts (convertFromTexts) and web/src/lib/xmlBuild.ts (buildTimecardsXml)
- Reverse (WTC/XML -> flattened CSV for review): web/src/lib/wtcXmlToCsv.ts
