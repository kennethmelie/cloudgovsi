-- Award notices, justifications and bundling notices announce decisions already made. Move them off the board.
update public.opportunities set stage = 'nobid', outcome_reason = 'Not a biddable notice (award, justification or bundling notice)'
where source = 'SAM.gov' and stage in ('new','qualify') and type ~* '^(award notice|justification|consolidate/\(substantially\) bundle|sale of surplus property|intent to bundle)';
